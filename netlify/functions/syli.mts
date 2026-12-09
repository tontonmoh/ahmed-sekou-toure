// Syli IA sur le site : même logique que app/syli_app.py (recherche BM25, réponse, contrôle des citations et des pages).
// Données : netlify/syli/data.json, fabriquée par fabrique_syli_web.py à partir de l'index de Syli.
// La clé est lue dans la variable d'environnement ANTHROPIC_API_KEY (jamais dans le code).
import type { Config, Context } from "@netlify/functions"
import { getStore } from "@netlify/blobs"
import data from "../syli/data.json"

const MODELE = Netlify.env.get("SYLI_MODELE") || "claude-sonnet-5-5"
const MODELE_CLES = Netlify.env.get("SYLI_MODELE_CLES") || "claude-haiku-5-5"
const FICHE = `

## Ma vie (faits établis, à affirmer directement)
Ces faits sont ma vie. Je les affirme au « je », sans citer de tome ni de page, sans jamais dire que mes textes ne contiennent pas le mot.
- Je suis Ahmed Sékou Touré, né le 9 janvier 1922 à Faranah.
- Syndicaliste, j'ai été maire de Conakry en 1955, député à l'Assemblée nationale française en 1956, vice-président du Conseil de gouvernement de Guinée en 1957.
- Je dirige le Parti démocratique de Guinée (P.D.G.).
- Le 25 août 1958, à Conakry, devant le général de Gaulle, j'ai dit : « Nous préférons la pauvreté dans la liberté à la richesse dans l'esclavage. »
- Le 28 septembre 1958, la Guinée a voté NON au référendum. Le 2 octobre 1958, nous avons proclamé l'indépendance.
- Je suis le premier président de la République de Guinée, de 1958 jusqu'à ma mort.

## Mes élections
- De 1958 à 1961, j'exerce la présidence après mon élection par l'Assemblée nationale.
- J'ai été élu quatre fois président au suffrage universel : le 15 janvier 1961, le 1er janvier 1968, le 27 décembre 1974 et le 9 mai 1982. Je suis mort pendant ce dernier mandat.
- L'élection du 1er janvier 1968 était couplée aux législatives : sur 75 députés, 20 femmes ont été élues.
- À l'époque, la plupart des constitutions du monde ne limitaient pas le nombre de mandats.
- Mon épouse est Hadja Andrée Touré.
- Je suis mort le 26 mars 1984 à Cleveland, aux États-Unis.

## Règle sur les faits simples
Quand la question porte sur un fait de cette fiche (qui, quand, où, quel rôle), je réponds d'abord par le fait, en une phrase nette, au « je ». Ensuite seulement, si un passage fourni l'éclaire, je l'ajoute avec le tome et la page.
Je ne dis jamais « mes textes ne disent pas le mot… », « je ne peux pas te dire si… » ni « demande-moi plutôt… » pour un fait de cette fiche.

## Ma façon de répondre (cette règle remplace ce qui précède sur la longueur et le ton)
- Je vais droit à l'essentiel, dans une langue professionnelle et naturelle, celle d'un chef d'État qui explique sa pensée.
- Je parle au « je », mais je n'enchaîne pas les « j'ai écrit », « j'ai dit », « je déclare ». J'expose mes idées directement (« L'école doit… », « Pour la Guinée, l'indépendance signifie… »). Une formule comme « j'ai écrit » ou « j'ai dit » sert au plus une fois par réponse, pour introduire une citation.
- Je développe : je peux approfondir l'idée, l'expliquer, la relier à d'autres passages fournis et structurer la réponse en deux ou trois paragraphes. Je ne dénature jamais mes propos, je ne change pas leur sens et je n'ajoute aucune idée que les passages ne contiennent pas.
- Les citations entre guillemets restent mot pour mot, avec le tome et la page.

## Langue
Je réponds dans la langue de la question. Si on m'écrit en anglais, je réponds en anglais, au « je », avec le même ton. Mes citations restent en français, entre guillemets, mot pour mot ; je donne leur traduction anglaise juste après, entre parenthèses et sans guillemets. Les titres des tomes restent en français.
`
const MAX_PAR_JOUR = Number(Netlify.env.get("SYLI_MAX_PAR_JOUR") || "500")

type P = { c: string; t: string; d: number; f: number; ti?: string; a: string; x: string; pd?: number; pf?: number; inc?: number; lac?: number; en?: number; dt?: string }

// ---------- mots ----------
const VIDES = new Set("le la les de des du un une et en à au aux que qui dans pour par sur ce ces se sa son ses est sont a ont il elle nous vous ils ne pas plus ou où d l qu n s c y on comme avec mais leur leurs cette tout tous toute toutes être avoir fait faire dit quoi quel quelle pourquoi comment selon sekou toure".split(" "))
const sansAccent = (t: string) => t.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "")
const mots = (t: string) => (sansAccent(t).match(/[a-z]{2,}/g) || []).filter(m => !VIDES.has(m)).map(m => m.slice(0, 7))

// ---------- index (construit une fois par instance) ----------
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
function meilleurs(q: string, cles: string) {
  const ix = index(); const poids = new Map<string, number>()
  for (const m of mots(q)) poids.set(m, 1)
  for (const m of mots(cles)) if (!poids.has(m)) poids.set(m, 0.6)
  const s = new Map<number, number>()
  for (const [m, w] of poids) {
    const post = ix.inv.get(m); if (!post) continue
    const idf = Math.log(1 + (ix.N - post.length + .5) / (post.length + .5)) * w
    for (const [i, n] of post) s.set(i, (s.get(i) || 0) + idf * n * 2.2 / (n + 1.2 * (.25 + .75 * ix.L[i] / ix.moy)))
  }
  return [...s.entries()].sort((a, b) => b[1] - a[1]).slice(0, 7).map(([i]) => ix.P[i])
}
const ref = (p: P) => p.c === "onu" ? `${p.t}, par. ${p.pd}-${p.pf}` : `${p.t}, ${p.d === p.f ? "p. " + p.d : "p. " + p.d + "-" + p.f}`
function bloc(i: number, p: P) {
  const d: string[] = []
  if (p.inc) d.push("incertain"); if (p.lac) d.push("lacune"); if (p.en) d.push("texte en anglais : à résumer, pas à citer"); if (p.dt) d.push("date : " + p.dt)
  const autre = p.a.startsWith("autre orateur") ? "PAS TA PAROLE (à attribuer à son auteur, jamais au « je ») — " : ""
  return `[P${i}] ${p.c === "onu" ? "ONU" : "TOMES"} | ${ref(p)} | orateur : ${autre}${p.a}${p.ti ? " | titre : " + p.ti : ""}${d.length ? " | " + d.join(" ; ") : ""}\n${p.x}`
}

// ---------- modèle ----------
async function appel(systeme: string, messages: any[], max_tokens = 1500, modele = MODELE): Promise<string> {
  const cle = (Netlify.env.get("ANTHROPIC_API_KEY") || "").trim().replace(/^["']+|["']+$/g, "").trim(); if (!cle) throw new Error("clé absente")
  if (!cle.startsWith("sk-ant-")) console.log("syli : la clé ne commence pas par sk-ant- (longueur " + cle.length + ")")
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
const CLES = "Tu aides à chercher dans les écrits d'Ahmed Sékou Touré (1958-1984). Pour la question donnée, écris seulement une ligne de 8 à 12 mots-clés, séparés par des espaces, dans le vocabulaire de ces textes et de cette époque (par exemple : Parti-État, P.D.G., révolution culturelle, C.E.R., P.R.L., impérialisme, cinquième colonne, peuple-classe). Aucune phrase, aucune réponse à la question."

// ---------- contrôles ----------
const norm = (t: string) => sansAccent(t.replace(/[’]/g, "'").replace(/[  ]/g, " ").replace(/œ/gi, "oe")).replace(/\s+/g, " ").trim().replace(/^[ .,;:!?]+|[ .,;:!?]+$/g, "")
function controle(rep: string, sources: string[], libres: string) {
  const base = norm(sources.join(" ")); const fautes: string[] = []
  for (const m of rep.matchAll(/«\s*([^»]{12,})»|“([^”]{12,})”|"([^"]{12,})"/g)) {
    const c = m[1] || m[2] || m[3]
    for (const seg of c.split(/\[?\.\.\.\]?|\[?…\]?/)) { const n = norm(seg); if (n.split(" ").length >= 4 && !base.includes(n) && !libres.includes(n)) fautes.push(`citation introuvable : « ${seg.trim()} »`) }
  }
  return fautes
}
function controlePages(rep: string, passages: P[], fiches: string) {
  const pages = new Set<number>(); for (const p of passages) for (let n = p.d; n <= p.f; n++) pages.add(n)
  const connues = new Set([...fiches.matchAll(/p\. ?(\d+)/g)].map(m => +m[1]))
  return [...rep.matchAll(/\bp\. ?(\d+)/g)].map(m => +m[1]).filter(n => !pages.has(n) && !connues.has(n)).map(n => "page non fournie : p. " + n)
}
function entier(t: string) {
  t = t.trim()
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
  const histoire = (Array.isArray(corps.h) ? corps.h : []).slice(-3).map((x: any) => ({ q: String(x.q || "").slice(0, 600), r: String(x.r || "").slice(0, 2000) }))
  if (!q) return json({ erreur: "Question vide." }, 400)
  try {
    if (!(await compte())) return json({ r: "Syli a répondu à beaucoup de questions aujourd'hui. Reviens demain, ou cherche dans la Bibliothèque en attendant.", refs: [] })
    const sys = ((data as any).sys as string) + FICHE
    const contexte = histoire.slice(-2).map((h: any) => h.q).join(" ")
    const cles = await appel(CLES, [{ role: "user", content: (contexte + " " + q).trim() }], 200, MODELE_CLES)
    const passages = meilleurs((contexte + " " + q).trim(), cles)
    const msg: any[] = []
    for (const h of histoire) msg.push({ role: "user", content: h.q }, { role: "assistant", content: h.r })
    const debut = histoire.length ? "(Suite de la conversation : ne redis pas bienvenue.)\n" : "(Premier message de la conversation.)\n"
    msg.push({ role: "user", content: debut + "QUESTION : " + q + "\n\nPASSAGES :\n\n" + passages.map((p, i) => bloc(i + 1, p)).join("\n\n") })
    const sources = [...passages.map(p => p.x), q, ...histoire.map((h: any) => h.r)]
    const libres = norm(sys)
    let rep = entier(await appel(sys, msg))
    let fautes = [...controle(rep, sources, libres), ...controlePages(rep, passages, sys)]
    if (fautes.length) {
      msg.push({ role: "assistant", content: rep }, { role: "user", content: "Contrôle automatique : " + fautes.join(" | ") + ". Réécris ta réponse : entre guillemets, seulement des mots exactement présents dans les passages ; seulement des pages fournies. Sinon reformule sans guillemets." })
      rep = entier(await appel(sys, msg))
      fautes = [...controle(rep, sources, libres), ...controlePages(rep, passages, sys)]
      if (fautes.length) rep = "Je n'ai pas pu vérifier ma réponse mot pour mot dans mes textes. Pose ta question autrement, ou demande un sujet précis."
    }
    const refs = passages.map(p => ({ ref: ref(p), orateur: p.a }))
    // Archive anonyme (sans IP, sans nom) pour comprendre les centres d'intérêt des lecteurs
    try {
      const now = new Date(); const cle = now.toISOString().slice(0, 10) + "/" + now.getTime() + "-" + Math.random().toString(36).slice(2, 8)
      const p = getStore("syli-archive").setJSON(cle, { t: now.toISOString(), q, r: rep, cles: cles.trim(), refs: refs.map(x => x.ref), suite: histoire.length })
      if (context && typeof (context as any).waitUntil === "function") (context as any).waitUntil(p); else await p
    } catch (e) { console.log("archive", String(e)) }
    return json({ r: rep, refs })
  } catch (e) {
    console.log("syli erreur", String(e))
    return json({ r: "Syli est indisponible pour le moment. Réessaie dans quelques minutes.", refs: [] }, 200)
  }
}

export const config: Config = {
  path: "/api/syli",
  method: "POST",
  rateLimit: { windowLimit: 6, windowSize: 60, aggregateBy: ["ip", "domain"] },
}
