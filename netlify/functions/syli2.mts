// Syli v2 : comprendre (Haiku) → chercher large (BM25 multi-requêtes + fusion) → rédiger (Sonnet) → vérifier (programme).
// Tourne à côté de la v1 (/api/syli) sur /api/syli2 tant que la comparaison n'est pas validée.
// La clé est lue dans la variable d'environnement ANTHROPIC_API_KEY (jamais dans le code).
import type { Config, Context } from "@netlify/functions"
import { getStore } from "@netlify/blobs"
import data from "../syli/data.json"
import faits from "../syli/faits.json"
import { PROMPT_V2 } from "../syli/prompt-v2"

const MODELE = Netlify.env.get("SYLI_MODELE") || "claude-sonnet-5-5"
const MODELE_PETIT = Netlify.env.get("SYLI_MODELE_CLES") || "claude-haiku-5-5"
const MODELE_COMPRENDRE = Netlify.env.get("SYLI_MODELE_COMPRENDRE") || MODELE
const MAX_PAR_JOUR = Number(Netlify.env.get("SYLI_MAX_PAR_JOUR") || "500")

type P = { c: string; t: string; d: number; f: number; ti?: string; a: string; x: string; pd?: number; pf?: number; inc?: number; lac?: number; en?: number; dt?: string }

// ---------- prompt complet : règles v2 + ma vie + fiches d'aujourd'hui (reprises de la v1) ----------
const SYS_V1 = (data as any).sys as string
const i0 = SYS_V1.indexOf("# FICHES AUJOURD'HUI")
const i1 = SYS_V1.indexOf("# MODÈLE DE RÉPONSE VALIDÉ")
const FICHES = i0 >= 0 ? SYS_V1.slice(i0, i1 > i0 ? i1 : undefined) : ""  // fiches d'aujourd'hui et auteurs, sans l'ancien modèle ni l'ancien format (120 mots, listes)
const MA_VIE = "# MA VIE (faits établis, à affirmer au « je » sans citer de tome)\n" + (faits as any).faits.map((f: string) => "- " + f).join("\n")
const SYS = PROMPT_V2 + "\n" + MA_VIE + "\n\n" + FICHES

// ---------- mots ----------
const VIDES = new Set("le la les de des du un une et en à au aux que qui dans pour par sur ce ces se sa son ses est sont a ont il elle nous vous ils ne pas plus ou où d l qu n s c y on comme avec mais leur leurs cette tout tous toute toutes être avoir fait faire dit quoi quel quelle pourquoi comment selon sekou toure tu te toi ton ta tes je me moi mon ma mes".split(" "))
const sansAccent = (t: string) => t.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "")
const mots = (t: string) => (sansAccent(t).match(/[a-z]{2,}/g) || []).filter(m => !VIDES.has(m)).map(m => m.slice(0, 7))

// ---------- index BM25 (construit une fois par instance) ----------
let IX: { P: P[]; inv: Map<string, [number, number][]>; L: number[]; N: number; moy: number } | null = null
function index() {
  if (IX) return IX
  const P = (data as any).P as P[]
  const inv = new Map<string, [number, number][]>(); const L: number[] = []
  P.forEach((p, i) => {
    const c = new Map<string, number>()
    for (const m of mots((p.ti || "") + " " + p.x)) c.set(m, (c.get(m) || 0) + 1)
    let n = 0; for (const [m, k] of c) { n += k; let l = inv.get(m); if (!l) inv.set(m, l = []); l.push([i, k]) }
    L.push(n || 1)
  })
  IX = { P, inv, L, N: P.length, moy: L.reduce((a, b) => a + b, 0) / P.length }
  return IX
}
function bm25(q: string, n = 40): number[] {
  const ix = index(); const s = new Map<number, number>()
  for (const m of new Set(mots(q))) {
    const post = ix.inv.get(m); if (!post) continue
    const idf = Math.log(1 + (ix.N - post.length + .5) / (post.length + .5))
    for (const [i, k] of post) s.set(i, (s.get(i) || 0) + idf * k * 2.2 / (k + 1.2 * (.25 + .75 * ix.L[i] / ix.moy)))
  }
  return [...s.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([i]) => i)
}
// Plusieurs requêtes → fusion par rang (RRF), priorité à sa parole, diversité par tome, 10 passages
function chercher(requetes: string[], type: string, garder = 10) {
  const ix = index(); const score = new Map<number, number>()
  requetes.filter(r => r && r.trim()).forEach((r, k) => {
    const poids = k === 0 ? 1.2 : 1
    bm25(r).forEach((i, rang) => score.set(i, (score.get(i) || 0) + poids / (60 + rang)))
  })
  // mots rares de la question (noms de lieux, de camps, de personnes) : les passages qui les contiennent remontent
  const rares = [...new Set(mots(requetes[0] || ""))].filter(m => { const l = ix.inv.get(m); return l && l.length <= 60 })
  for (const m of rares) for (const [i] of ix.inv.get(m)!) score.set(i, (score.get(i) || 0) + .02)
  const autre = (p: P) => p.a.startsWith("autre orateur")
  const liste = (p: P) => (p.x.match(/\d+°/g) || []).length > 8  // listes de noms : peu d'explication
  const tri = [...score.entries()].map(([i, s]) => { const p = ix.P[i]; let v = s; if (autre(p) && type !== "autre_orateur") v *= .6; if (liste(p)) v *= .45; return [i, v] as [number, number] }).sort((a, b) => b[1] - a[1])
  const choisis: number[] = []; const parTome = new Map<string, number>()
  for (const [i] of tri) {
    const t = ix.P[i].t; if ((parTome.get(t) || 0) >= 4) continue
    choisis.push(i); parTome.set(t, (parTome.get(t) || 0) + 1)
    if (choisis.length >= garder) break
  }
  // le passage qui suit le meilleur, s'il est du même texte, pour le contexte
  const b = choisis[0]; if (b !== undefined && ix.P[b + 1] && ix.P[b + 1].t === ix.P[b].t && ix.P[b + 1].d <= ix.P[b].f + 1 && !choisis.includes(b + 1)) choisis.splice(1, 0, b + 1)
  return choisis.map(i => ix.P[i])
}
const ref = (p: P) => p.c === "onu" ? `${p.t}, par. ${p.pd}-${p.pf}` : `${p.t}, ${p.d === p.f ? "p. " + p.d : "p. " + p.d + "-" + p.f}`
function bloc(i: number, p: P) {
  const d: string[] = []
  if (p.inc) d.push("incertain"); if (p.lac) d.push("lacune"); if (p.en) d.push("texte en anglais : à résumer, pas à citer"); if (p.dt) d.push("date : " + p.dt)
  const autre = p.a.startsWith("autre orateur") ? "AUTRE ORATEUR, PAS TA PAROLE — " : ""
  return `[P${i}] ${p.c === "onu" ? "ONU" : "TOMES"} | ${ref(p)} | ${autre}orateur : ${p.a}${p.ti ? " | titre : " + p.ti : ""}${d.length ? " | " + d.join(" ; ") : ""}\n${p.x}`
}

// ---------- appels au modèle ----------
async function appel(systeme: string, messages: any[], max_tokens: number, modele: string): Promise<string> {
  const cle = (Netlify.env.get("ANTHROPIC_API_KEY") || "").trim().replace(/^["']+|["']+$/g, "").trim(); if (!cle) throw new Error("clé absente")
  let sansReflexion = true
  for (let essai = 0; essai < 3; essai++) {
    const corps: any = { model: modele, max_tokens: sansReflexion ? max_tokens : max_tokens + 3000, system: [{ type: "text", text: systeme, cache_control: { type: "ephemeral" } }], messages }
    if (sansReflexion) corps.thinking = { type: "disabled" }
    const r = await fetch("https://api.anthropic.com/v1/messages", { method: "POST", headers: { "x-api-key": cle, "anthropic-version": "2023-06-01", "content-type": "application/json" }, body: JSON.stringify(corps) })
    const d: any = await r.json()
    if (!r.ok) { if (r.status === 400 && JSON.stringify(d).includes("thinking") && sansReflexion) { sansReflexion = false; continue } throw new Error("API " + r.status) }
    const texte = (d.content || []).filter((b: any) => b.type === "text").map((b: any) => b.text).join("").trim()
    if (texte) return texte
    sansReflexion = false; max_tokens += 3000
  }
  throw new Error("réponse vide")
}

const COMPRENDRE = `Tu prépares la recherche dans les écrits d'Ahmed Sékou Touré (1958-1984) : discours, rapports et conférences du P.D.G., tomes de ses œuvres, discours à l'ONU.
Réponds UNIQUEMENT par un objet JSON, sans texte autour :
{"type":"fait|personnel|pensee|present|jugement|autre_orateur|hors_sujet","lecture":"le sens que Sékou Touré donnerait à la question, en une phrase","intention":"ce que la personne veut savoir, en une phrase","requetes":["4 à 5 formulations de recherche de 6 à 12 mots chacune, dans le vocabulaire de ses textes et de son époque"],"noms":["noms propres, lieux, dates, institutions utiles"]}
Règles :
- personnel : sa vie privée, sa famille, son enfance, son épouse, ses goûts, ses souvenirs. fait : qui, quand, où, combien, quel rôle (une réponse courte suffit). pensee : ses idées, ses raisons ; toute question en « pourquoi », « à quoi servait », « qu'est-ce que », « comment voyais-tu » est pensee. present : la question parle de la Guinée ou du monde d'aujourd'hui. jugement : seulement quand on lui demande d'évaluer ses propres actes (a-t-il eu raison, bilan, héros ou tyran) ; « quels arguments pour… aujourd'hui » est une question present. autre_orateur : un ministre, un témoin, une déposition. hors_sujet : rien à voir avec lui ou son époque.
- Pour une question d'aujourd'hui, traduis-la vers les principes qu'il défendait (ex. entrepreneuriat → initiative, production, travail, économie nationale ; réseaux sociaux → information, propagande, éducation politique, presse).
- Vocabulaire d'époque utile : Parti-État, P.D.G., révolution culturelle, C.E.R., P.R.L., peuple-classe, impérialisme, néo-colonialisme, cinquième colonne, investissement humain, démocratie nationale, unité africaine.
- Si la question suit une conversation, tiens compte du contexte pour comprendre de quoi elle parle.
- Lis les mots au-delà du sens littéral. Avant d'écrire les requêtes, demande-toi : que veut dire le mot au sens propre ? au sens figuré ? et qu'est-ce qu'un chef d'État révolutionnaire de 1958 aurait entendu par là ? Écris dans "lecture" le sens qui compte le plus pour lui. Consacre au moins deux requêtes à ce sens-là, et garde une requête pour le sens propre.
- Exemples : « premier trophée de la Guinée indépendante » → pour lui, les conquêtes de souveraineté (proclamation de l'indépendance, admission à l'ONU, création de l'armée nationale, création du franc guinéen), puis seulement les coupes et les prix. « plus grande fierté » → la dignité, le NON du 28 septembre, l'unité nationale. « ennemi » → impérialisme, colonialisme, cinquième colonne, et aussi les ennemis intérieurs qu'il nomme : la paresse, la corruption, l'ignorance. « héritage » → ce qu'il veut transmettre à la jeunesse et au Parti.
- Pour « premier », « plus ancien », « dernier », « combien » : prévois une requête avec les dates et les événements fondateurs (1958, 1959, 1960).
- Dictature, tueries, répression, morts, prisonniers, camp Boiro : en plus des agressions extérieures, consacre au moins deux requêtes à la répression intérieure (complot, arrestation, détenus politiques, tribunal révolutionnaire, condamnation à mort, exécution, traîtres, camp Boiro).`

function lireJSON(t: string): any {
  const a = t.indexOf("{"), b = t.lastIndexOf("}")
  try { return JSON.parse(t.slice(a, b + 1)) } catch { return null }
}

// ---------- contrôles ----------
const norm = (t: string) => sansAccent(t.replace(/[’]/g, "'").replace(/[  ]/g, " ").replace(/œ/gi, "oe")).replace(/\s+/g, " ").trim().replace(/^[ .,;:!?]+|[ .,;:!?]+$/g, "")
const CITE = /«\s*([^»]{12,})»|“([^”]{12,})”|"([^"]{12,})"/g
function verifier(rep: string, passages: P[], autresSources: string[], libres: string, type: string) {
  const normP = passages.map(p => norm(p.x)); const base = norm(autresSources.join(" "))
  const bloquant: string[] = [], style: string[] = []
  for (const m of rep.matchAll(CITE)) {
    const c = m[1] || m[2] || m[3]
    for (const seg of c.split(/\[?\.\.\.\]?|\[?…\]?/)) {
      const n = norm(seg); if (n.split(" ").length < 4) continue
      const k = normP.findIndex(x => x.includes(n))
      if (k < 0) { if (!base.includes(n) && !libres.includes(n)) bloquant.push(`citation introuvable : « ${seg.trim()} »`); continue }
      // une citation d'un autre orateur introduite au « je »
      if (passages[k].a.startsWith("autre orateur")) {
        const avant = rep.slice(0, m.index!); const debut = Math.max(avant.lastIndexOf("."), avant.lastIndexOf("\n"), avant.lastIndexOf("!"), avant.lastIndexOf("?"))
        if (/\b(je|j'|j’|mon|mes|ma)\b|\bnous (?:avons|l['’]avons)\b/i.test(avant.slice(debut + 1))) bloquant.push(`la citation « ${seg.trim().slice(0, 60)}… » est de ${passages[k].a.replace("autre orateur ", "")} : nomme-le, ne la mets pas au « je »`)
      }
    }
  }
  const pages = new Set<number>(); for (const p of passages) for (let n = p.d; n <= p.f; n++) pages.add(n)
  const connues = new Set([...libres.matchAll(/p\. ?(\d+)/g)].map(m => +m[1]))
  for (const m of rep.matchAll(/\bp\. ?(\d+)/g)) if (!pages.has(+m[1]) && !connues.has(+m[1])) bloquant.push("page non fournie : p. " + m[1])
  const tics = (rep.match(/\bj['’]ai (?:écrit|dit|déclaré|affirmé)\b|\bje l['’]ai (?:écrit|dit|déclaré)\b|\bje (?:déclare|dis)\b|\bnous l['’]avons (?:écrit|dit|déclaré)\b/gi) || []).length
  if (tics > 1) style.push(`trop de « j'ai écrit / j'ai dit » (${tics}) : expose tes idées directement, une formule au plus`)
  if (/\b(?:mes|nos|ces|les) (?:écrits|textes|tomes|pages)\b[^.?!]{0,40}\bne (?:\w+ )?(?:parlent|disent|donnent|précisent|datent|citent|traitent|nomment|mentionnent|indiquent|répondent)\b|\b(?:le|ce) (?:texte|passage|tome)\b[^.?!]{0,30}\bne (?:\w+ )?(?:dit|donne|précise|date|cite|nomme|mentionne|indique)\b|\bje n['’]ai pas (?:trouvé|la donnée)|\bje ne (?:trouve|sais) pas\b/i.test(rep)) style.push("retire toute phrase sur ce que tes écrits ne disent pas : garde seulement ce que tu sais")
  if (/le jugement est à toi/i.test(rep)) style.push("retire la phrase « Le jugement est à toi » : termine sur ton idée")
  const horsCit = rep.replace(/«[^»]*»|“[^”]*”|"[^"]*"/g, " ").replace(/\bmes (?:écrits|textes)\b/gi, " ").replace(/^Bienvenue[^\n]*/i, " ").replace(/Si tu (?:veux|le souhaites)[^.?!]*[.?!]/gi, " ")
  if (type !== "personnel" && type !== "fait" && /\b(?:je|j['’]|moi|selon moi|mon|ma|mes)\b/i.test(horsCit)) style.push("hors citations, remplace « je », « moi », « mon », « ma », « mes » par « nous », « notre », « nos » : le sujet est public")
  const nbMots = rep.replace(/^Bienvenue[^\n]*/i, "").split(/\s+/).filter(Boolean).length
  const sensible = /dictat|tuer|répress|repress|boiro|prison|exécut|execut|morts?\b/i.test(rep)
  if ((type === "fait" && nbMots > 110) || (nbMots > 210 && !(sensible && nbMots <= 320))) style.push(`réponse trop longue (${nbMots} mots) : garde ${type === "fait" ? "80" : "170"} mots au plus, en gardant les meilleures citations`)
  return { bloquant, style }
}
function entier(t: string) {
  t = t.replace(/\*{1,2}([^*\n]+)\*{1,2}/g, "$1").replace(/^#+\s*/gm, "").trim()  // pas de mise en forme Markdown sur la page
  if (t && !".!?»)…".includes(t[t.length - 1])) { const i = Math.max(...[".", "!", "?", "»"].map(c => t.lastIndexOf(c))); if (i > t.length * .5) t = t.slice(0, i + 1) + "\n(Écris suite pour continuer.)" }
  return t
}

// ---------- plafond du jour ----------
async function compte(): Promise<boolean> {
  const store = getStore("syli-compteur"); const jour = new Date().toISOString().slice(0, 10)
  const n = Number((await store.get(jour)) || "0")
  if (n >= MAX_PAR_JOUR) return false
  await store.set(jour, String(n + 1)); return true
}
const json = (o: unknown, status = 200) => Response.json(o, { status, headers: { "cache-control": "no-store" } })

export default async (req: Request, context: Context) => {
  if (req.method !== "POST") return json({ erreur: "POST seulement" }, 405)
  let corps: any = {}; try { corps = await req.json() } catch { }
  const q = String(corps.q || "").trim().slice(0, 600)
  const histoire = (Array.isArray(corps.h) ? corps.h : []).slice(-3).map((x: any) => ({ q: String(x.q || "").slice(0, 600), r: String(x.r || "").slice(0, 2500) }))
  const sujets = (Array.isArray(corps.sujets) ? corps.sujets : []).slice(-8).map((s: any) => String(s || "").slice(0, 160)).filter(Boolean)
  if (!q) return json({ erreur: "Question vide." }, 400)
  const t0 = Date.now()
  try {
    if (!(await compte())) return json({ r: "Syli a répondu à beaucoup de questions aujourd'hui. Reviens demain, ou cherche dans la Bibliothèque en attendant.", refs: [] })
    // 1. Comprendre
    const contexte = [sujets.length ? "Sujets abordés plus tôt : " + sujets.join(" | ") : "", ...histoire.map((h: any) => "Question précédente : " + h.q)].filter(Boolean).join("\n")
    const plan = lireJSON(await appel(COMPRENDRE, [{ role: "user", content: (contexte ? contexte + "\n\n" : "") + "QUESTION : " + q }], 500, corps.mc === "haiku" ? MODELE_PETIT : MODELE_COMPRENDRE)) || {}
    const type = ["fait", "personnel", "pensee", "present", "jugement", "autre_orateur", "hors_sujet"].includes(plan.type) ? plan.type : "pensee"
    const requetes = [((histoire.at(-1)?.q || "") + " " + q).trim(), ...(Array.isArray(plan.requetes) ? plan.requetes.slice(0, 5).map(String) : []), Array.isArray(plan.noms) ? plan.noms.join(" ") : ""]
    // 2. Chercher
    const passages = type === "hors_sujet" ? chercher(requetes, type, 4) : chercher(requetes, type)
    // 3. Rédiger
    const msg: any[] = []
    for (const h of histoire) msg.push({ role: "user", content: h.q }, { role: "assistant", content: h.r })
    const tete = (histoire.length ? "(Suite de la conversation : ne redis pas bienvenue.)" : "(Premier message de la conversation.)") +
      (sujets.length ? "\nSUJETS DÉJÀ ABORDÉS : " + sujets.join(" | ") : "") +
      `\nTYPE : ${type}\nINTENTION : ${plan.intention || q}` + (plan.lecture ? `\nLECTURE : ${plan.lecture}` : "")
    msg.push({ role: "user", content: tete + "\n\nQUESTION : " + q + "\n\nPASSAGES :\n\n" + passages.map((p, i) => bloc(i + 1, p)).join("\n\n") })
    const autres = [q, ...histoire.map((h: any) => h.r)]
    const libres = norm(SYS)
    let rep = entier(await appel(SYS, msg, type === "fait" || type === "personnel" ? 600 : 1300, MODELE))
    // 4. Vérifier, un seul correctif ciblé
    let v = verifier(rep, passages, autres, libres, type)
    let corrige = false
    const tard = Date.now() - t0 > 12000
    if (tard && !v.bloquant.length) v.style = v.style.filter(x => x.startsWith("retire toute phrase"))  // trop tard pour une réécriture de style : on garde la réponse
    if (v.bloquant.length || v.style.length) {
      corrige = true
      msg.push({ role: "assistant", content: rep }, { role: "user", content: "Contrôle automatique : " + [...v.bloquant, ...v.style].join(" | ") + ".\nRéécris ta réponse en corrigeant seulement ces points. Entre guillemets, uniquement des mots exactement présents dans les passages, avec des pages fournies ; sinon reformule sans guillemets." })
      rep = entier(await appel(SYS, msg, 1300, tard ? MODELE_PETIT : MODELE))
      v = verifier(rep, passages, autres, libres, type)
      if (v.bloquant.length) rep = "Je n'ai pas pu vérifier ma réponse mot pour mot dans mes textes. Pose ta question autrement, ou demande un sujet précis."
    }
    const refs = passages.map(p => ({ ref: ref(p), orateur: p.a }))
    try {
      const now = new Date(); const cle = now.toISOString().slice(0, 10) + "/" + now.getTime() + "-" + Math.random().toString(36).slice(2, 8)
      const p = getStore("syli-archive").setJSON(cle, { v: 2, t: now.toISOString(), q, r: rep, type, intention: plan.intention || "", lecture: plan.lecture || "", mc: corps.mc === "haiku" ? "haiku" : "sonnet", requetes: requetes.slice(1), refs: refs.map(x => x.ref), suite: histoire.length, corrige, ms: Date.now() - t0 })
      if (context && typeof (context as any).waitUntil === "function") (context as any).waitUntil(p); else await p
    } catch (e) { console.log("archive", String(e)) }
    return json({ r: rep, refs, type, lecture: plan.lecture || "", ms: Date.now() - t0 })
  } catch (e) {
    console.log("syli2 erreur", String(e))
    return json({ r: "Syli est indisponible pour le moment. Réessaie dans quelques minutes.", refs: [] }, 200)
  }
}

export const config: Config = {
  path: "/api/syli2",
  method: "POST",
  rateLimit: { windowLimit: 10, windowSize: 60, aggregateBy: ["ip", "domain"] },
}
