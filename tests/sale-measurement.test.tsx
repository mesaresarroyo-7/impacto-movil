import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { advisor, sale } from './fixtures';
import type { Plan } from '../src/lib/types';
import SaleForm from '../src/components/SaleForm';

const { saveSale } = vi.hoisted(() => ({ saveSale: vi.fn() }));
vi.mock('../src/lib/api', () => ({ api: { saveSale }, ApiError: class extends Error {} }));

const plan: Plan = { id: 'plan', name: 'Max 29.90', service_type: 'movil', monthly_price: 29.9,
  technology: null, includes_tv: false, active: true, version: 1, created_at: '2026-11-01T00:00:00Z' };
const props = { plans: [plan], users: [advisor], profile: advisor, onSaved: vi.fn(), onClose: vi.fn() };
const submit = () => fireEvent.click(screen.getByRole('button', { name: 'Registrar venta' }));
function mobileSale() {
  fireEvent.change(screen.getByLabelText(/Plan contratado/), { target: { value: 'plan' } });
  fireEvent.change(screen.getByLabelText(/Nombres y apellidos/), { target: { value: 'Cliente prueba' } });
  fireEvent.change(screen.getByLabelText(/Número de documento/), { target: { value: '12345678' } });
  fireEvent.change(screen.getByLabelText(/Celular de contacto/), { target: { value: '900000001' } });
}
function markCase() {
  fireEvent.click(screen.getByLabelText(/Incluir en la medición/));
  fireEvent.change(screen.getByLabelText(/Fase/), { target: { value: 'preprueba' } });
  fireEvent.change(screen.getByLabelText(/Caso del Anexo 4/), { target: { value: 'V01' } });
  fireEvent.change(screen.getByLabelText(/Código de jornada/), { target: { value: 'UAT-A' } });
}

beforeEach(() => { sessionStorage.clear(); saveSale.mockReset(); props.onSaved.mockClear(); });
afterEach(cleanup);

it('conserva el inicio al validar, recuperar el borrador y reintentar el guardado', async () => {
  let ms = 1000;
  vi.spyOn(performance, 'now').mockImplementation(() => ms);
  const view = render(<SaleForm {...props}/>);
  ms = 4000;
  submit();
  expect(saveSale).not.toHaveBeenCalled();
  mobileSale();
  markCase();
  view.unmount();
  ms = 11000;
  render(<SaleForm {...props}/>);
  expect(screen.getByLabelText(/Código de jornada/)).toHaveProperty('value', 'UAT-A');
  saveSale.mockRejectedValueOnce(new Error('Conexión interrumpida')).mockResolvedValueOnce(sale());
  submit();
  await screen.findByText('Conexión interrumpida');
  const [first, , , request] = saveSale.mock.calls[0];
  expect(first.capture_duration_seconds).toBe(10);
  ms = 15098;
  submit();
  await waitFor(() => expect(props.onSaved).toHaveBeenCalledTimes(1));
  expect(saveSale).toHaveBeenLastCalledWith(expect.objectContaining({
    capture_duration_seconds: 14.098, capture_started_at: first.capture_started_at,
    app_version: import.meta.env.VITE_IMPACTO_RELEASE,
    measurement_case: 'V01', measurement_phase: 'preprueba', measurement_run: 'UAT-A',
  }), undefined, undefined, request);
});

it('registra la medición de tiempo y versión de una venta normal sin etiquetarla como caso del PI', async () => {
  saveSale.mockResolvedValue(sale());
  render(<SaleForm {...props}/>);
  mobileSale();
  submit();
  await waitFor(() => expect(props.onSaved).toHaveBeenCalledTimes(1));
  const [payload] = saveSale.mock.calls[0];
  expect(payload.capture_duration_seconds).toBeGreaterThanOrEqual(0);
  expect(payload.app_version).toBe(import.meta.env.VITE_IMPACTO_RELEASE);
  expect(payload).not.toHaveProperty('measurement_phase');
});

it('al corregir una venta previa deja intactos los datos de su captura inicial', async () => {
  const current = sale({ advisor_id: advisor.id, status: 'observada' });
  saveSale.mockResolvedValue(current);
  render(<SaleForm {...props} sale={current}/>);
  expect(screen.queryByLabelText(/Incluir en la medición/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Guardar corrección' }));
  await waitFor(() => expect(props.onSaved).toHaveBeenCalledTimes(1));
  const [payload] = saveSale.mock.calls[0];
  for (const field of ['capture_started_at', 'app_version', 'capture_duration_seconds', 'measurement_run']) {
    expect(payload).not.toHaveProperty(field);
  }
});

it('mantiene los datos de un borrador antiguo y exige empezar de nuevo para usarlo en el Anexo 4', async () => {
  const view = render(<SaleForm {...props}/>);
  mobileSale();
  view.unmount();
  const key = `impacto-sale-draft-v1:${advisor.id}:new`;
  const legacy = JSON.parse(sessionStorage.getItem(key)!);
  delete legacy.clock;
  sessionStorage.setItem(key, JSON.stringify(legacy));
  render(<SaleForm {...props}/>);
  markCase();
  submit();
  await screen.findByText(/Este borrador se inició sin un cronómetro/);
  expect(saveSale).not.toHaveBeenCalled();
  fireEvent.click(screen.getByLabelText(/Incluir en la medición/));
  saveSale.mockResolvedValue(sale());
  submit();
  await waitFor(() => expect(props.onSaved).toHaveBeenCalledTimes(1));
  expect(saveSale.mock.calls[0][0]).toMatchObject({ client_name: 'Cliente prueba', capture_duration_seconds: null });
});
