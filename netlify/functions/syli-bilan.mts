// Bilan anonyme des questions posées à Syli : nombre par jour et mots-clés les plus fréquents (aucun texte de question).
import type { Config } from "@netlify/functions"
import { getStore } from "@netlify/blobs"

const VIDES = new Set("de la le les des du et en un une à au aux pour par sur dans".split(" "))

export default async (req: Request) => {
  const jours = Math.min(90, Math.max(1, Number(new URL(req.url).searchParams.get("jours") || "30")))
  const store = getStore("syli-archive")
  const parJour: Record<string, number> = {}; const mots = new Map<string, number>(); let total = 0, suites = 0
  const depuis = new Date(Date.now() - jours * 86400000).toISOString().slice(0, 10)
  const { blobs } = await store.list()
  const cles = blobs.map(b => b.key).filter(k => k.slice(0, 10) >= depuis).slice(-2000)
  for (const k of cles) {
    const j = k.slice(0, 10); parJour[j] = (parJour[j] || 0) + 1; total++
    const d: any = await store.get(k, { type: "json" }); if (!d) continue
    if (d.suite) suites++
    for (const m of String(d.cles || "").toLowerCase().split(/[\s,;]+/)) if (m.length > 2 && !VIDES.has(m)) mots.set(m, (mots.get(m) || 0) + 1)
  }
  const top = [...mots.entries()].sort((a, b) => b[1] - a[1]).slice(0, 40).map(([mot, n]) => ({ mot, n }))
  return Response.json({ periode_jours: jours, total, questions_de_suite: suites, par_jour: parJour, mots_cles: top }, { headers: { "cache-control": "no-store" } })
}

export const config: Config = { path: "/api/syli-bilan", method: "GET", rateLimit: { windowLimit: 10, windowSize: 60, aggregateBy: ["ip", "domain"] } }
