// Prox-e — Edge Function : notification « nouvelle commande » sur les téléphones / tablettes de la boutique.
// Appelée par le déclencheur trg_orders_push (pg_net) à chaque commande créée.
// Sécurité : ne fait rien pour une commande de plus de 10 minutes ou déjà notifiée (push_sent_at),
// donc un appel répété ou forgé n'envoie rien de plus.
// Clés VAPID : coffre-fort Supabase (vapid_public / vapid_private), lues via push_keys().
import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const TZ = "Europe/Paris";
const eur = (c: number) => ((c || 0) / 100).toLocaleString("fr-FR", { style: "currency", currency: "EUR" });
const quand = (iso: string) => new Date(iso).toLocaleString("fr-FR", {
  timeZone: TZ, weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit",
});
const json = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  let orderId = "";
  try { orderId = String((await req.json()).order_id || ""); } catch (_) { /* corps vide */ }
  if (!/^[0-9a-f-]{36}$/i.test(orderId)) return json({ ok: false, error: "order_id manquant" }, 400);

  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

  // On « réserve » la commande : une seule notification, et seulement pour une commande récente
  const since = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  const { data: o, error } = await sb.from("orders")
    .update({ push_sent_at: new Date().toISOString() })
    .eq("id", orderId).is("push_sent_at", null).gte("created_at", since)
    .select("id,tenant_id,number,customer_name,pickup_at,total_cents")
    .maybeSingle();
  if (error) return json({ ok: false, error: error.message }, 500);
  if (!o) return json({ ok: true, sent: 0, skipped: true });

  const { data: subs } = await sb.from("push_subscriptions").select("id,endpoint,p256dh,auth").eq("tenant_id", o.tenant_id);
  if (!subs || !subs.length) return json({ ok: true, sent: 0 });

  const { data: keys } = await sb.rpc("push_keys");
  const k = Array.isArray(keys) ? keys[0] : keys;
  if (!k || !k.public_key || !k.private_key) return json({ ok: false, error: "clés manquantes" }, 500);
  webpush.setVapidDetails("mailto:contact@proxe-commande.fr", k.public_key, k.private_key);

  const { data: t } = await sb.from("tenants").select("slug").eq("id", o.tenant_id).maybeSingle();
  const payload = JSON.stringify({
    title: `Nouvelle commande n° ${o.number}`,
    body: [o.customer_name, o.pickup_at ? "retrait " + quand(o.pickup_at) : "", eur(o.total_cents)].filter(Boolean).join(" · "),
    url: t ? `/#/b/${t.slug}/gestion` : "/",
    tag: "commande-" + o.id,
  });

  let sent = 0;
  const dead: string[] = [];
  await Promise.all(subs.map(async (s) => {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 3600, urgency: "high" });
      sent++;
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode;
      if (code === 404 || code === 410) dead.push(s.id); // appareil désabonné : on le retire
    }
  }));
  if (dead.length) await sb.from("push_subscriptions").delete().in("id", dead);
  return json({ ok: true, sent, removed: dead.length });
});
