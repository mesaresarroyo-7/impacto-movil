const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'no-store',
};

function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers });
}

function publishableKey() {
  const keys = Deno.env.get('SUPABASE_PUBLISHABLE_KEYS');
  return (keys ? JSON.parse(keys).default : undefined)
    || Deno.env.get('SUPABASE_PUBLISHABLE_KEY')
    || Deno.env.get('SUPABASE_ANON_KEY');
}

async function consultarProveedor(dni: string) {
  const endpoint = Deno.env.get('RENIEC_URL');
  const token = Deno.env.get('RENIEC_TOKEN');
  if (!endpoint || !token) throw new Error('Proveedor sin configurar');

  const url = new URL(endpoint);
  if (url.protocol !== 'https:' || url.username || url.password) {
    throw new Error('Proveedor inválido');
  }
  url.searchParams.set('numero', dni);
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
    redirect: 'error',
    signal: AbortSignal.timeout(4_000),
  });
  if (response.status === 404) return { encontrado: false };
  if (!response.ok) throw new Error('Proveedor no disponible');

  // Ajustar este mapeo al contrato del proveedor antes de habilitar el modo real.
  const result = await response.json();
  const nombre = [result?.first_name, result?.first_last_name, result?.second_last_name]
    .filter((part): part is string => typeof part === 'string' && Boolean(part.trim()))
    .map(part => part.trim())
    .join(' ');
  if (nombre.length < 3 || nombre.length > 120) return { encontrado: false };
  return { encontrado: true, origen: 'reniec', nombre_completo: nombre, telefono: null };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (req.method !== 'POST') return json({ error: 'Método no permitido' }, 405);

  const authorization = req.headers.get('Authorization') ?? '';
  if (!/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/i.test(authorization)) {
    return json({ error: 'Inicia sesión para consultar un DNI' }, 401);
  }

  const body: { dni?: unknown } | null = await req.json().catch(() => null);
  if (typeof body?.dni !== 'string' || !/^[0-9]{8}$/.test(body.dni)) {
    return json({ error: 'Escribe los ocho dígitos del DNI' }, 400);
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL');
    const apikey = publishableKey();
    if (!supabaseUrl || !apikey) throw new Error('Supabase sin configurar');
    const modoReal = Deno.env.get('DNI_MODO') === 'real';

    // PostgREST comprueba el JWT y la función SQL decide si el perfil puede consultar.
    const response = await fetch(new URL('/rest/v1/rpc/consultar_cliente_dni', supabaseUrl), {
      method: 'POST',
      headers: { authorization, apikey, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_dni: body.dni, p_incluir_demo: !modoReal }),
      signal: AbortSignal.timeout(3_000),
    });
    if (response.status === 401 || response.status === 403) {
      return json({ error: 'Tu sesión no permite consultar clientes' }, response.status);
    }
    if (!response.ok) throw new Error('Consulta no disponible');

    const result = await response.json();
    if (result.encontrado || !modoReal || /^999900(?:0[1-9]|1[0-9]|20)$/.test(body.dni)) {
      return json(result);
    }
    return json(await consultarProveedor(body.dni));
  } catch {
    return json({ error: 'No se pudo consultar. Puedes completar los datos a mano.' }, 502);
  }
});
