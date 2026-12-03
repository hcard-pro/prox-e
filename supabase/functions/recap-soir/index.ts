// Prox-e — Edge Function Supabase : récap des commandes du lendemain (via Resend)
// Appelée toutes les heures par pg_cron. Chaque boutique reçoit son récap à l'heure
// choisie dans Réglages (table privée tenant_recap), une seule fois par jour (recap_sent_on).
// Secrets utilisés : RESEND_API_KEY, MAIL_FROM (déjà définis pour send-order-email).
// ?dry=1 : simulation sans envoi (renvoie ce qui serait envoyé maintenant).
import { createClient } from "npm:@supabase/supabase-js@2";
const TZ = "Europe/Paris";
const dayKey = (d: any) => new Date(d).toLocaleDateString("sv-SE", { timeZone: TZ });
const heure = (iso: any) => new Date(iso).toLocaleTimeString("fr-FR", { timeZone: TZ, hour: "2-digit", minute: "2-digit" });
const eur = (c: any) => ((c || 0) / 100).toLocaleString("fr-FR", { style: "currency", currency: "EUR" });
const esc = (s: any) => String(s ?? "").replace(/[&<>"]/g, (c: string) => (({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }) as any)[c]);

// Les commentaires d'articles sont stockés dans orders.note sous la forme « Nom : commentaire »
function splitNote(note: any, items: any[]) {
  const rest: string[] = [];
  String(note || "").split("\n").forEach((l) => {
    const it = items.find((i) => !i.comment && l.startsWith(i.name + " : "));
    if (it) it.comment = l.slice(it.name.length + 3).trim();
    else if (l.trim()) rest.push(l);
  });
  return rest.join("\n");
}

function dayBlock(date: string, cmds: any[]) {
  const jour = new Date(date + "T12:00:00").toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" });
  const box = '<span style="display:inline-block;width:13px;height:13px;border:1.5px solid #111"></span>';
  const td = 'style="border:1px solid #bbb;padding:5px 7px;vertical-align:top;text-align:left"';
  const th = 'style="border:1px solid #bbb;padding:5px 7px;background:#f2f2f2;text-align:left;font-size:12px"';
  const h2 = 'style="font-size:15px;margin:18px 0 6px;padding:3px 8px;background:#eee;border-left:4px solid #111"';

  // 1. Total par produit
  const agg: any = {};
  cmds.forEach((o) => o.items.forEach((i) => {
    const a = (agg[i.name] = agg[i.name] || { q: 0, com: [] });
    a.q += i.qty;
    if (i.comment) a.com.push(`n° ${o.number} (${o.customer_name}) : ${i.comment}`);
  }));
  const prod = Object.entries(agg).sort((a, b) => b[1].q - a[1].q).map(([n, a]) =>
    `<tr><td ${td}>${box}</td><td ${td}>${esc(n)}${a.com.map((c) => `<div style="font-size:12px;color:#555">↳ ${esc(c)}</div>`).join("")}</td><td ${td}><b style="font-size:16px">${a.q}</b></td></tr>`).join("");

  // 2. Sur-mesure
  const cakes: any[] = [];
  cmds.forEach((o) => o.cakes.forEach((c) => cakes.push({ c, o })));
  const ck = cakes.map(({ c, o }) => `<div style="border:1.5px solid #111;border-radius:6px;padding:6px 10px;margin-bottom:8px">
    <b>${box} ${heure(o.pickup_at)} · n° ${esc(o.number)} · ${esc(o.customer_name)}</b> ${esc(o.customer_phone || "")}
    <div style="font-size:16px;margin:2px 0"><b>${esc(c.category || "Gâteau sur-mesure")}</b> — ${esc(c.size_label)}</div>
    ${c.model_title ? `<div>Modèle : ${esc(c.model_title)}</div>` : ""}${c.flavor ? `<div>Parfum / variété : ${esc(c.flavor)}</div>` : ""}
    <div>Décoration : ${c.decos && c.decos.length ? esc(c.decos.join(", ")) : "aucune"}</div>
    ${c.inscription ? `<div><b>Inscription : « ${esc(c.inscription)} »</b></div>` : ""}${c.note ? `<div>Remarque : ${esc(c.note)}</div>` : ""}
    ${c.photo_paths && c.photo_paths.length ? `<div style="color:#666;font-size:12px">${c.photo_paths.length} photo(s) d’inspiration : voir la commande dans l’appli</div>` : ""}
  </div>`).join("");

  // 3. Retraits par heure
  const ord = cmds.map((o) => {
    const due = o.total_cents - (o.amount_paid_cents || 0);
    const pay = o.paid ? "Payée" : o.amount_paid_cents > 0 ? "Reste " + eur(due) : "À payer " + eur(o.total_cents);
    const lignes = o.items.map((i) => `${i.qty} × ${esc(i.name)}${i.comment ? ` <i>(${esc(i.comment)})</i>` : ""}`)
      .concat(o.cakes.map((c) => "<b>" + esc(c.category || "Gâteau sur-mesure") + "</b> : " + esc(c.size_label) + (c.model_title ? " · modèle « " + esc(c.model_title) + " »" : "") + (c.flavor ? " · " + esc(c.flavor) : "")));
    const livr = o.fulfillment_mode === "delivery" && o.delivery_address
      ? `<br><b>Livraison</b> : ${esc(o.delivery_address.label || [o.delivery_address.line1, o.delivery_address.postcode, o.delivery_address.city].filter(Boolean).join(" "))}` : "";
    return `<tr><td ${td}>${box}</td><td ${td}><b>${heure(o.pickup_at)}</b></td><td ${td}><b>n° ${esc(o.number)} · ${esc(o.customer_name)}</b><br><span style="color:#666">${esc(o.customer_phone || "")}</span>${livr}</td>
      <td ${td}>${lignes.join("<br>")}${o.restNote ? `<div style="font-size:12px;color:#555">Remarque : ${esc(o.restNote)}</div>` : ""}</td><td ${td}${o.paid ? "" : ' style="font-weight:700"'}>${pay}</td></tr>`;
  }).join("");

  const nbPieces = Object.values(agg).reduce((s, a) => s + a.q, 0);
  return `<h1 style="font-size:20px;margin:22px 0 0;padding-top:10px;border-top:3px solid #111">${esc(jour.charAt(0).toUpperCase() + jour.slice(1))}</h1>
  <div style="color:#666">${cmds.length} commande(s) · ${nbPieces} pièce(s) · ${cakes.length} sur-mesure</div>
  ${cmds.length ? `
  <h2 ${h2}>1. À produire — total par produit</h2>
  ${prod ? `<table style="border-collapse:collapse;width:100%"><tr><th ${th}>Fait</th><th ${th}>Produit</th><th ${th}>Qté</th></tr>${prod}</table>` : "<p>Aucun produit du catalogue.</p>"}
  ${cakes.length ? `<h2 ${h2}>2. Gâteaux sur-mesure (${cakes.length})</h2>${ck}` : ""}
  <h2 ${h2}>${cakes.length ? 3 : 2}. Commandes par heure de retrait</h2>
  <table style="border-collapse:collapse;width:100%"><tr><th ${th}>Prête</th><th ${th}>Heure</th><th ${th}>Client</th><th ${th}>Contenu</th><th ${th}>Paiement</th></tr>${ord}</table>`
  : "<p><b>Aucune commande ce jour-là.</b></p>"}`;
}

function recapHTML(nom: string, titre: string, days: { date: string; cmds: any[] }[]) {
  const total = days.reduce((s, d) => s + d.cmds.length, 0);
  const resume = days.length > 1
    ? `<table style="border-collapse:collapse;margin-top:8px">${days.map((d) => `<tr><td style="padding:2px 12px 2px 0">${esc(new Date(d.date + "T12:00:00").toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "short" }))}</td><td style="padding:2px 0"><b>${d.cmds.length}</b> commande(s)</td></tr>`).join("")}</table>` : "";
  return `<!doctype html><html lang="fr"><body style="font-family:Arial,sans-serif;color:#111;font-size:14px;max-width:760px">
  <div style="font-size:22px;font-weight:bold">${esc(titre)}</div>
  <div style="color:#666">${esc(nom)} · ${total} commande(s) au total</div>${resume}
  ${days.map((d) => dayBlock(d.date, d.cmds)).join("")}
  <p style="color:#888;font-size:11px;margin-top:20px">Récap Prox-e — vous pouvez aussi l’imprimer depuis l’appli.</p>
  </body></html>`;
}


const addDay = (date: string, n: number) => {
  const d = new Date(date + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10);
};
const fmtCourt = (date: string) => new Date(date + "T12:00:00").toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" });

// Commandes d'une boutique pour une liste de jours (clé AAAA-MM-JJ, heure de Paris)
async function loadDays(sb: any, tenantId: string, dates: string[]) {
  const from = new Date(dates[0] + "T00:00:00Z").getTime() - 12 * 3600e3;
  const to = new Date(dates[dates.length - 1] + "T23:59:59Z").getTime() + 12 * 3600e3;
  const { data: rows, error } = await sb.from("orders").select("*, order_items(*), order_cakes(*)")
    .eq("tenant_id", tenantId).gte("pickup_at", new Date(from).toISOString()).lte("pickup_at", new Date(to).toISOString())
    .neq("status", "canceled").order("pickup_at");
  if (error) throw new Error(error.message);
  const all = (rows || []).map((o: any) => {
    o.items = (o.order_items || []).map((i: any) => ({ name: i.name, qty: i.qty }));
    o.cakes = o.order_cakes || [];
    o.restNote = splitNote(o.note, o.items);
    return o;
  });
  return dates.map((date) => ({ date, cmds: all.filter((o: any) => dayKey(o.pickup_at) === date) }));
}

async function sendMail(to: string[], subject: string, html: string, replyTo?: string) {
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${Deno.env.get("RESEND_API_KEY")}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: Deno.env.get("MAIL_FROM"), to, subject, html, reply_to: replyTo }),
  });
  if (!r.ok) throw new Error(await r.text());
}

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const splitMails = (s: string) => String(s || "").split(/[,;\s]+/).filter(Boolean);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const url = new URL(req.url);
  const dry = url.searchParams.get("dry") === "1";
  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const now = new Date();
  const today = dayKey(now);
  const demain = dayKey(now.getTime() + 24 * 3600e3);

  // ---------- Envoi manuel depuis l'appli (utilisateur connecté de la boutique) ----------
  const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  let body: any = {};
  try { body = await req.json(); } catch { /* corps vide (cron) */ }
  if (body && body.manual) {
    const { data: u } = await sb.auth.getUser(token);
    if (!u || !u.user) return json({ error: "Connexion requise" }, 401);
    const { data: prof } = await sb.from("profiles").select("tenant_id,role").eq("id", u.user.id).maybeSingle();
    const tenantId = prof && prof.role === "shop" ? prof.tenant_id : (prof && prof.role === "super_admin" ? body.tenant_id : null);
    if (!tenantId) return json({ error: "Boutique introuvable" }, 403);

    const start = /^\d{4}-\d{2}-\d{2}$/.test(body.start || "") ? body.start : demain;
    const nb = Math.min(Math.max(parseInt(body.days) || 1, 1), 14);
    const dates = Array.from({ length: nb }, (_, i) => addDay(start, i));

    const [{ data: t }, { data: br }] = await Promise.all([
      sb.from("tenants").select("name").eq("id", tenantId).maybeSingle(),
      sb.from("tenant_recap").select("recap_email,recap_manual_at").eq("tenant_id", tenantId).maybeSingle(),
    ]);
    const { data: lg } = await sb.from("tenant_branding").select("legal_email").eq("tenant_id", tenantId).maybeSingle();
    const to = splitMails(br?.recap_email);
    if (!to.length) return json({ error: "Aucune adresse e-mail de récap enregistrée" }, 400);
    // Anti-abus : un envoi manuel toutes les 30 secondes maximum
    if (br?.recap_manual_at && now.getTime() - new Date(br.recap_manual_at).getTime() < 30e3)
      return json({ error: "Patientez quelques secondes avant un nouvel envoi" }, 429);
    await sb.from("tenant_recap").update({ recap_manual_at: now.toISOString() }).eq("tenant_id", tenantId);

    try {
      const days = await loadDays(sb, tenantId, dates);
      const total = days.reduce((s, d) => s + d.cmds.length, 0);
      const titre = nb === 1 ? `Commandes du ${fmtCourt(start)}` : `Commandes du ${fmtCourt(dates[0])} au ${fmtCourt(dates[nb - 1])}`;
      await sendMail(to, `📋 ${titre} — ${total} commande(s) — ${t?.name || ""}`, recapHTML(t?.name || "", titre, days), lg?.legal_email || undefined);
      return json({ ok: true, commandes: total, destinataires: to.length });
    } catch (e) {
      return json({ error: "Envoi impossible : " + String((e as Error).message || e) }, 502);
    }
  }

  // ---------- Envoi automatique du soir (pg_cron, toutes les heures) ----------
  const hParis = Number(now.toLocaleString("en-GB", { timeZone: TZ, hour: "2-digit", hour12: false }));
  let qb = sb.from("tenant_recap").select("tenant_id,recap_email,recap_hour,recap_sent_on")
    .eq("recap_auto", true).not("recap_email", "is", null);
  if (!dry) qb = qb.lte("recap_hour", hParis);
  const { data: brands, error } = await qb;
  if (error) return json({ error: error.message }, 500);

  const out: any[] = [];
  for (const b of (brands || []).filter((x: any) => dry || x.recap_sent_on !== today)) {
    try {
      const { data: t } = await sb.from("tenants").select("name").eq("id", b.tenant_id).maybeSingle();
      if (!t) continue;
      const { data: lg } = await sb.from("tenant_branding").select("legal_email").eq("tenant_id", b.tenant_id).maybeSingle();
      const days = await loadDays(sb, b.tenant_id, [demain]);
      const n = days[0].cmds.length;
      const to = splitMails(b.recap_email);
      if (dry) { out.push({ destinataires: to.length, commandes: n }); continue; }

      const { data: locked } = await sb.from("tenant_recap").update({ recap_sent_on: today })
        .eq("tenant_id", b.tenant_id).or(`recap_sent_on.is.null,recap_sent_on.neq.${today}`).select("tenant_id");
      if (!locked || !locked.length) continue;
      try {
        await sendMail(to, n ? `📋 ${n} commande(s) pour demain — ${t.name}` : `📋 Aucune commande pour demain — ${t.name}`,
          recapHTML(t.name, `Commandes du ${fmtCourt(demain)}`, days), lg?.legal_email || undefined);
        out.push({ envoye: n });
      } catch (e) {
        await sb.from("tenant_recap").update({ recap_sent_on: b.recap_sent_on }).eq("tenant_id", b.tenant_id);
        out.push({ erreur: String(e) });
      }
    } catch (e) { out.push({ erreur: String(e) }); }
  }
  return json({ heure: hParis, demain, dry, resultats: out });
});
