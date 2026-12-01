// Prox-e — Edge Function Supabase : récap des commandes du lendemain (via Resend)
// Appelée toutes les heures par pg_cron. Chaque boutique reçoit son récap à l'heure
// choisie dans Réglages (tenant_branding.recap_*), une seule fois par jour (recap_sent_on).
// Secrets utilisés : RESEND_API_KEY, MAIL_FROM (déjà définis pour send-order-email).
// ?dry=1 : simulation sans envoi (renvoie ce qui serait envoyé maintenant).
import { createClient } from "npm:@supabase/supabase-js@2";
const TZ = "Europe/Paris";
const dayKey = (d) => new Date(d).toLocaleDateString("sv-SE", { timeZone: TZ });
const heure = (iso) => new Date(iso).toLocaleTimeString("fr-FR", { timeZone: TZ, hour: "2-digit", minute: "2-digit" });
const eur = (c) => ((c || 0) / 100).toLocaleString("fr-FR", { style: "currency", currency: "EUR" });
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

// Les commentaires d'articles sont stockés dans orders.note sous la forme « Nom : commentaire »
function splitNote(note: any, items: any[]) {
  const rest = [];
  String(note || "").split("\n").forEach((l) => {
    const it = items.find((i) => !i.comment && l.startsWith(i.name + " : "));
    if (it) it.comment = l.slice(it.name.length + 3).trim();
    else if (l.trim()) rest.push(l);
  });
  return rest.join("\n");
}

function recapHTML(nom: string, date: string, cmds: any[]) {
  const jour = new Date(date + "T12:00:00").toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" });
  const box = '<span style="display:inline-block;width:13px;height:13px;border:1.5px solid #111"></span>';
  const td = 'style="border:1px solid #bbb;padding:5px 7px;vertical-align:top;text-align:left"';
  const th = 'style="border:1px solid #bbb;padding:5px 7px;background:#f2f2f2;text-align:left;font-size:12px"';
  const h2 = 'style="font-size:15px;margin:18px 0 6px;padding:3px 8px;background:#eee;border-left:4px solid #111"';

  // 1. Total par produit
  const agg = {};
  cmds.forEach((o) => o.items.forEach((i) => {
    const a = (agg[i.name] = agg[i.name] || { q: 0, com: [] });
    a.q += i.qty;
    if (i.comment) a.com.push(`n° ${o.number} (${o.customer_name}) : ${i.comment}`);
  }));
  const prod = Object.entries(agg).sort((a, b) => b[1].q - a[1].q).map(([n, a]) =>
    `<tr><td ${td}>${box}</td><td ${td}>${esc(n)}${a.com.map((c) => `<div style="font-size:12px;color:#555">↳ ${esc(c)}</div>`).join("")}</td><td ${td}><b style="font-size:16px">${a.q}</b></td></tr>`).join("");

  // 2. Sur-mesure
  const cakes = [];
  cmds.forEach((o) => o.cakes.forEach((c) => cakes.push({ c, o })));
  const ck = cakes.map(({ c, o }) => `<div style="border:1.5px solid #111;border-radius:6px;padding:6px 10px;margin-bottom:8px">
    <b>${box} ${heure(o.pickup_at)} · n° ${esc(o.number)} · ${esc(o.customer_name)}</b> ${esc(o.customer_phone || "")}
    <div><b>Gâteau sur-mesure</b> — ${esc(c.size_label)}</div>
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
      .concat(o.cakes.map((c) => "Gâteau : " + esc(c.size_label) + (c.flavor ? " · " + esc(c.flavor) : "")));
    const livr = o.fulfillment_mode === "delivery" && o.delivery_address
      ? `<br><b>Livraison</b> : ${esc(o.delivery_address.label || [o.delivery_address.line1, o.delivery_address.postcode, o.delivery_address.city].filter(Boolean).join(" "))}` : "";
    return `<tr><td ${td}>${box}</td><td ${td}><b>${heure(o.pickup_at)}</b></td><td ${td}><b>n° ${esc(o.number)} · ${esc(o.customer_name)}</b><br><span style="color:#666">${esc(o.customer_phone || "")}</span>${livr}</td>
      <td ${td}>${lignes.join("<br>")}${o.restNote ? `<div style="font-size:12px;color:#555">Remarque : ${esc(o.restNote)}</div>` : ""}</td><td ${td}${o.paid ? "" : ' style="font-weight:700"'}>${pay}</td></tr>`;
  }).join("");

  const nbPieces = Object.values(agg).reduce((s, a) => s + a.q, 0);
  return `<!doctype html><html lang="fr"><body style="font-family:Arial,sans-serif;color:#111;font-size:14px;max-width:760px">
  <h1 style="font-size:20px;margin:0">Commandes du ${esc(jour)}</h1>
  <div style="color:#666">${esc(nom)} · ${cmds.length} commande(s) · ${nbPieces} pièce(s) · ${cakes.length} sur-mesure</div>
  ${cmds.length ? `
  <h2 ${h2}>1. À produire — total par produit</h2>
  ${prod ? `<table style="border-collapse:collapse;width:100%"><tr><th ${th}>Fait</th><th ${th}>Produit</th><th ${th}>Qté</th></tr>${prod}</table>` : "<p>Aucun produit du catalogue.</p>"}
  ${cakes.length ? `<h2 ${h2}>2. Gâteaux sur-mesure (${cakes.length})</h2>${ck}` : ""}
  <h2 ${h2}>${cakes.length ? 3 : 2}. Commandes par heure de retrait</h2>
  <table style="border-collapse:collapse;width:100%"><tr><th ${th}>Prête</th><th ${th}>Heure</th><th ${th}>Client</th><th ${th}>Contenu</th><th ${th}>Paiement</th></tr>${ord}</table>`
  : "<p><b>Aucune commande pour demain.</b></p>"}
  <p style="color:#888;font-size:11px;margin-top:20px">Récap automatique Prox-e — vous pouvez aussi l’imprimer depuis l’appli (Production › Imprimer demain).</p>
  </body></html>`;
}


Deno.serve(async (req) => {
  const url = new URL(req.url);
  const dry = url.searchParams.get("dry") === "1";
  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const now = new Date();
  const hParis = Number(now.toLocaleString("en-GB", { timeZone: TZ, hour: "2-digit", hour12: false }));
  const today = dayKey(now);
  const demain = dayKey(now.getTime() + 24 * 3600e3);

  let qb = sb.from("tenant_branding").select("tenant_id,recap_email,recap_hour,recap_sent_on")
    .eq("recap_auto", true).not("recap_email", "is", null);
  if (!dry) qb = qb.lte("recap_hour", hParis);
  const { data: brands, error } = await qb;
  if (error) return Response.json({ error: error.message }, { status: 500 });

  const out: any[] = [];
  for (const b of (brands || []).filter((x: any) => dry || x.recap_sent_on !== today)) {
    try {
      const { data: t } = await sb.from("tenants").select("name").eq("id", b.tenant_id).maybeSingle();
      if (!t) continue;
      const from = new Date(now.getTime() - 12 * 3600e3).toISOString();
      const to = new Date(now.getTime() + 60 * 3600e3).toISOString();
      const { data: rows } = await sb.from("orders").select("*, order_items(*), order_cakes(*)")
        .eq("tenant_id", b.tenant_id).gte("pickup_at", from).lte("pickup_at", to)
        .neq("status", "canceled").order("pickup_at");
      const cmds = (rows || []).filter((o: any) => dayKey(o.pickup_at) === demain).map((o: any) => {
        o.items = (o.order_items || []).map((i: any) => ({ name: i.name, qty: i.qty }));
        o.cakes = o.order_cakes || [];
        o.restNote = splitNote(o.note, o.items);
        return o;
      });
      const toList = String(b.recap_email).split(/[,;\s]+/).filter(Boolean);
      if (dry) { out.push({ destinataires: toList.length, commandes: cmds.length }); continue; }

      // Verrou : un seul envoi par jour et par boutique
      const { data: locked } = await sb.from("tenant_branding").update({ recap_sent_on: today })
        .eq("tenant_id", b.tenant_id).or(`recap_sent_on.is.null,recap_sent_on.neq.${today}`).select("tenant_id");
      if (!locked || !locked.length) continue;

      const r = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${Deno.env.get("RESEND_API_KEY")}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          from: Deno.env.get("MAIL_FROM"),
          to: toList,
          subject: cmds.length ? `📋 ${cmds.length} commande(s) pour demain — ${t.name}` : `📋 Aucune commande pour demain — ${t.name}`,
          html: recapHTML(t.name, demain, cmds),
        }),
      });
      if (!r.ok) {
        await sb.from("tenant_branding").update({ recap_sent_on: b.recap_sent_on }).eq("tenant_id", b.tenant_id);
        out.push({ erreur: await r.text() });
      } else out.push({ envoye: cmds.length });
    } catch (e) { out.push({ erreur: String(e) }); }
  }
  return Response.json({ heure: hParis, demain, dry, resultats: out });
});
