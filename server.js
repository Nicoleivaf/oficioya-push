import express from 'express';
import webpush from 'web-push';
import { createClient } from '@supabase/supabase-js';
import cors from 'cors';

const app = express();
app.use(express.json());
app.use(cors());

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_SERVICE_KEY
);

webpush.setVapidDetails(
  'mailto:contacto@oficioya.cl',
  process.env.VAPID_PUBLIC_KEY,
  process.env.VAPID_PRIVATE_KEY
);

app.get('/', (_, res) => res.json({ status: 'OficioYa Push Server OK' }));

app.post('/subscribe', async (req, res) => {
  const { userId, subscription } = req.body;
  if (!userId || !subscription) return res.status(400).json({ error: 'Faltan datos' });
  const { error } = await supabase.from('usuarios').update({ push_token: JSON.stringify(subscription) }).eq('id', userId);
  if (error) return res.status(500).json({ error: error.message });
  res.json({ ok: true });
});

app.post('/notificar-proveedores', async (req, res) => {
  const { solicitudId, tipoServicio, descripcion, latCliente, lngCliente, urgencia } = req.body;
  try {
    const { data: proveedores } = await supabase.from('usuarios').select('*').eq('rol', 'proveedor').eq('activo', true).contains('especialidades', [tipoServicio]);
    const cercanos = (proveedores || []).filter(p => p.push_token && p.lat && p.lng).map(p => ({ ...p, distancia: haversine(latCliente, lngCliente, p.lat, p.lng) })).filter(p => p.distancia <= 5).sort((a, b) => a.distancia - b.distancia);
    if (cercanos.length === 0) return res.json({ ok: true, notificados: 0 });
    const masCercano = cercanos[0];
    await supabase.from('solicitudes').update({ proveedor_id: masCercano.id, distancia_km: masCercano.distancia.toFixed(2), eta_minutos: Math.round(masCercano.distancia * 12) }).eq('id', solicitudId);
    const payload = JSON.stringify({ title: 'Nueva solicitud cercana', body: tipoServicio + ' - ' + (descripcion || '').slice(0, 60), url: '/worker?solicitud=' + solicitudId, urgencia, solicitudId });
    const resultados = await Promise.allSettled(cercanos.slice(0, 3).map(p => webpush.sendNotification(JSON.parse(p.push_token), payload)));
    res.json({ ok: true, notificados: resultados.filter(r => r.status === 'fulfilled').length, masCercano: masCercano.nombre, distanciaKm: masCercano.distancia.toFixed(2) });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.post('/notificar-cliente', async (req, res) => {
  const { clienteId, proveedorNombre, tipoServicio, etaMinutos } = req.body;
  try {
    const { data: cliente } = await supabase.from('usuarios').select('push_token').eq('id', clienteId).single();
    if (!cliente?.push_token) return res.json({ ok: true });
    await webpush.sendNotification(JSON.parse(cliente.push_token), JSON.stringify({ title: 'Proveedor en camino', body: proveedorNombre + ' aceptó tu solicitud. Llega en ~' + etaMinutos + ' min', url: '/confirm' }));
    res.json({ ok: true });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.post('/notificar-mensaje', async (req, res) => {
  const { destinatarioId, emisorNombre, preview } = req.body;
  try {
    const { data: dest } = await supabase.from('usuarios').select('push_token').eq('id', destinatarioId).single();
    if (!dest?.push_token) return res.json({ ok: true });
    await webpush.sendNotification(JSON.parse(dest.push_token), JSON.stringify({ title: emisorNombre, body: (preview || 'Nuevo mensaje').slice(0, 80), url: '/chat' }));
    res.json({ ok: true });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

function haversine(lat1, lng1, lat2, lng2) {
  const R = 6371, dLat = (lat2-lat1)*Math.PI/180, dLng = (lng2-lng1)*Math.PI/180;
  const a = Math.sin(dLat/2)**2 + Math.cos(lat1*Math.PI/180)*Math.cos(lat2*Math.PI/180)*Math.sin(dLng/2)**2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
}

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log('OficioYa Push Server en puerto ' + PORT));
