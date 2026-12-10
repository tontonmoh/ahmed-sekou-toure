// Journal privé des questions posées à Syli : réservé à Moh, protégé par un code (seule son empreinte est ici).
import type { Config } from "@netlify/functions"
import { getStore } from "@netlify/blobs"

const EMPREINTE = "7a54d7584e87e12b9e49214172b60b44813441b48ef12cacd81df607cca30fc9"

async function sha256(t: string) {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t))
  return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, "0")).join("")
}

export default async (req: Request) => {
  const u = new URL(req.url)
  const code = (req.headers.get("x-code") || "").trim().toLowerCase()
  if (!code || (await sha256(code)) !== EMPREINTE) return Response.json({ erreur: "Code incorrect." }, { status: 401 })
  const jour = /^\d{4}-\d{2}-\d{2}$/.test(u.searchParams.get("jour") || "") ? u.searchParams.get("jour")! : new Date().toISOString().slice(0, 10)
  const store = getStore("syli-archive")
  const { blobs } = await store.list({ prefix: jour + "/" })
  const items: any[] = []
  for (const b of blobs.slice(-400)) {
    const d: any = await store.get(b.key, { type: "json" }); if (!d) continue
    items.push({ t: d.t || "", v: d.v || 1, q: d.q || "", r: d.r || "", type: d.type || "", lecture: d.lecture || "", refs: d.refs || [], suite: d.suite || 0, corrige: !!d.corrige, ms: d.ms || 0, test: d.mc === "haiku" })
  }
  items.sort((a, b) => a.t < b.t ? -1 : 1)
  return Response.json({ jour, total: items.length, items }, { headers: { "cache-control": "no-store" } })
}

export const config: Config = { path: "/api/syli-journal", method: "GET", rateLimit: { windowLimit: 20, windowSize: 60, aggregateBy: ["ip", "domain"] } }
