import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import MeasurementExport from '../src/components/MeasurementExport';
import { inspectMeasurement, measurementCsv, type MeasurementRow } from '../src/lib/measurementReport';
import type { Sale } from '../src/lib/types';
import { sale } from './fixtures';

const rpc = vi.hoisted(() => vi.fn());
vi.mock('../src/lib/supabase', () => ({ supabase: { rpc } }));
afterEach(() => { cleanup(); rpc.mockReset(); });

const row: MeasurementRow = {
  sale_id: 'id-1', reference: 'IM-42', request_id: 'req-1', phase: 'preprueba',
  run_code: 'a', case_code: 'V01', advisor_id: 'ase01', advisor_name: '=Asesor',
  advisor_role: 'asesor', control_id: null, service: 'movil', operation: 'linea_nueva',
  plan: 'Max 29.90', plan_version: 3, decoders: 0, repeaters: 0,
  opened_at: '2026-12-01T12:00:00Z', saved_at: '2026-12-01T12:02:00Z',
  local_date: '2026-12-01', minutes: 2, duration_seconds: 119.8,
  app_version: '1.2.0+abc', corrections: 1, identified_author: true,
  creation_event_id: 'created', reviewer_id: null, review_event_id: null, review_at: null,
};

describe('Anexo 4', () => {
  it('conserva tiempos independientes y deja los campos del observador vacíos', () => {
    const csv = measurementCsv([row]);
    const [headers, values] = csv.slice(1).split('\r\n').map(line => line.split(';').map(cell => cell.slice(1, -1)));
    const fields = Object.fromEntries(headers.map((key, i) => [key, values[i]]));
    expect(values).toHaveLength(headers.length);
    expect(fields).toMatchObject({
      asesor: "'=Asesor", minutos: '2', duracion_seg: '119.8', version_app: '1.2.0+abc',
      version_plan: '3', correcciones: '1', autor_identificado: 'true', revisor_verificable: 'false',
      tiempo_activo_asesor_min: '', caso_completado_y_causa: '', observador: '',
    });
    expect(headers).not.toContain('document_number');
  });

  it('exige ocho casos distintos y su servicio previsto por cada uno de los cuatro asesores', () => {
    const complete: MeasurementRow[] = Array.from({ length: 32 }, (_, i) => ({
      ...row, advisor_id: 'ase' + Math.floor(i / 8), case_code: 'V0' + (1 + i % 8),
      service: i % 8 < 4 ? 'movil' : 'fijo',
    }));
    expect(inspectMeasurement(complete)).toMatchObject({ completeSet: true, mobile: 16, fixed: 16, advisors: 4 });
    const repeated = complete.map((value, i) => i === 31 ? { ...value, case_code: 'V01' } : value);
    expect(inspectMeasurement(repeated)).toMatchObject({ completeSet: false, duplicates: 1 });
    expect(inspectMeasurement([row]).deviations).toEqual([]);
    expect(inspectMeasurement([{ ...row, plan: 'Otro', repeaters: 1 }]).deviations[0].fields).toEqual(['plan', 'repetidores']);
    expect(inspectMeasurement(complete.slice(0, 3))).toMatchObject({ completeSet: false, mobile: 3, advisors: 1 });
  });

  it('consulta la jornada exacta y descarta respuestas tardías al cambiar de fase', async () => {
    let finishFirst!: (value: unknown) => void;
    const firstRequest = new Promise(resolve => { finishFirst = resolve; });
    rpc.mockImplementation((_name, { p_phase }) => ({
      abortSignal: () => p_phase === 'preprueba' ? firstRequest : Promise.resolve({ data: [{ ...row, phase: 'posprueba', run_code: 'b' }], error: null }),
    }));
    const sales: Sale[] = [
      sale({ measurement_phase: 'preprueba', measurement_run: 'a' }),
      sale({ measurement_phase: 'posprueba', measurement_run: 'b' }),
      sale({ measurement_phase: null, measurement_run: null }),
    ];
    render(<MeasurementExport sales={sales}/>);
    expect(rpc).toHaveBeenCalledWith('export_measurement_run', { p_phase: 'preprueba', p_run: 'a' });
    fireEvent.change(screen.getByLabelText('Fase de medición'), { target: { value: 'posprueba' } });
    expect(rpc).toHaveBeenCalledWith('export_measurement_run', { p_phase: 'posprueba', p_run: 'b' });
    await screen.findByText('Muestra parcial · 1 de 32 registros');
    finishFirst({ data: [], error: null });
    await waitFor(() => expect((screen.getByRole('button', { name: 'Descargar Anexo 4' }) as HTMLButtonElement).disabled).toBe(false));
    expect(screen.getAllByRole('option').map(element => element.textContent)).toEqual(['Preprueba', 'Posprueba', 'b']);
  });

  it('descarga un CSV parcial con la fecha de Lima de la medición', async () => {
    rpc.mockReturnValue({ abortSignal: async () => ({ data: [row], error: null }) });
    const originalUrl = globalThis.URL;
    const createObjectURL = vi.fn(() => 'blob:medicion');
    vi.stubGlobal('URL', class extends originalUrl {
      static createObjectURL = createObjectURL;
      static revokeObjectURL = vi.fn();
    });
    let file = '';
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function(this: HTMLAnchorElement) {
      file = this.download;
    });
    try {
      render(<MeasurementExport sales={[sale({ measurement_phase: 'preprueba', measurement_run: 'a' })]}/>);
      await screen.findByText('Muestra parcial · 1 de 32 registros');
      vi.useFakeTimers();
      fireEvent.click(screen.getByRole('button', { name: 'Descargar Anexo 4' }));
      expect(file).toBe('preprueba_20261201.csv');
      expect(createObjectURL).toHaveBeenCalledWith(expect.any(Blob));
      vi.runOnlyPendingTimers();
    } finally {
      vi.useRealTimers();
      click.mockRestore();
      vi.unstubAllGlobals();
    }
  });
});
