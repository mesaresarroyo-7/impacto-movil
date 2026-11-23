import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import type { ClientDniMatch } from '../lib/types';

type Consulta = { dni: string };
type Resultado = { consulta: Consulta; estado: ClientDniMatch['origen'] | 'no-encontrado' | 'error' };

export function useConsultaDni(onMatch: (dni: string, cliente: ClientDniMatch) => void) {
  const [consulta, setConsulta] = useState<Consulta | null>(null);
  const [resultado, setResultado] = useState<Resultado | null>(null);

  useEffect(() => {
    if (!consulta) return;
    const controller = new AbortController();
    async function consultar(solicitud: Consulta) {
      try {
        const cliente = await api.consultarClienteDni(solicitud.dni, controller.signal);
        if (controller.signal.aborted) return;
        if (cliente) onMatch(solicitud.dni, cliente);
        setResultado({ consulta: solicitud, estado: cliente?.origen ?? 'no-encontrado' });
      } catch {
        if (!controller.signal.aborted) setResultado({ consulta: solicitud, estado: 'error' });
      }
    }
    const timer = window.setTimeout(() => { void consultar(consulta); }, 250);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [consulta, onMatch]);

  const estado: Resultado['estado'] | 'inactivo' | 'buscando' =
    !consulta ? 'inactivo' : resultado?.consulta === consulta ? resultado.estado : 'buscando';
  return { estado, buscar: (dni: string) => setConsulta(/^\d{8}$/.test(dni) ? { dni } : null) };
}
