import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import SaleForm from '../src/components/SaleForm';
import type { ClientDniMatch, Plan } from '../src/lib/types';
import { advisor, deferred, sale } from './fixtures';

const { consultarClienteDni, saveSale } = vi.hoisted(() => ({
  consultarClienteDni: vi.fn(),
  saveSale: vi.fn(),
}));
vi.mock('../src/lib/api', () => ({ api: { consultarClienteDni, saveSale }, ApiError: class extends Error {} }));

const plan: Plan = {
  id: 'plan', name: 'Plan Demo', service_type: 'movil', monthly_price: 29.9, technology: null,
  includes_tv: false, active: true, version: 1, created_at: '2026-11-01T00:00:00Z',
};
const fiberPlan: Plan = { ...plan, id: 'fiber', service_type: 'fijo' };
const onSaved = vi.fn();
const props = { plans: [plan, fiberPlan], users: [advisor], profile: advisor, onSaved, onClose: vi.fn() };
const byDocument = () => screen.getByLabelText(/Número de documento/);
const byName = () => screen.getByLabelText(/Nombres y apellidos/);
const byPhone = () => screen.getByLabelText(/Celular de contacto/);
const enter = (element: HTMLElement, value: string) => fireEvent.change(element, { target: { value } });
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Registrar venta' }));
const cachedClient: ClientDniMatch = {
  nombre_completo: 'Cliente ficticio recurrente', telefono: '900000001', origen: 'cache',
};
const demoClient: ClientDniMatch = {
  nombre_completo: 'Cliente ficticio nuevo', telefono: null, origen: 'reniec_demo',
};

beforeEach(() => {
  sessionStorage.clear();
  consultarClienteDni.mockReset();
  saveSale.mockReset().mockResolvedValue(sale());
  onSaved.mockClear();
});
afterEach(cleanup);

it('autocompleta un cliente recurrente, permite corregir sus datos y registra el origen', async () => {
  consultarClienteDni.mockResolvedValueOnce(cachedClient);
  render(<SaleForm {...props}/>);
  enter(screen.getByLabelText(/Plan contratado/), plan.id);
  enter(byDocument(), '99990001');
  await screen.findByText(/Cliente registrado/);
  expect(byName()).toHaveProperty('value', cachedClient.nombre_completo);
  expect(byPhone()).toHaveProperty('value', cachedClient.telefono);
  enter(byName(), 'Cliente ficticio corregido');
  enter(byPhone(), '900000099');
  save();
  await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
  expect(saveSale.mock.calls[0][0]).toMatchObject({
    client_name: 'Cliente ficticio corregido', phone: '900000099', origen_datos_cliente: 'cache',
  });
});

it('carga solo el nombre del modo demo y conserva la dirección ingresada a mano', async () => {
  consultarClienteDni.mockResolvedValueOnce(demoClient);
  render(<SaleForm {...props}/>);
  fireEvent.click(screen.getByRole('button', { name: /Hogar/ }));
  enter(screen.getByLabelText(/Plan contratado/), fiberPlan.id);
  enter(screen.getByLabelText(/Distrito de instalación/), 'Distrito demo');
  enter(screen.getByLabelText(/Dirección de instalación/), 'Calle de demostración');
  enter(byDocument(), '99990010');
  await screen.findByText(/modo demo/);
  expect(byName()).toHaveProperty('value', demoClient.nombre_completo);
  expect(byPhone()).toHaveProperty('value', '');
  expect(screen.getByLabelText(/Dirección de instalación/)).toHaveProperty('value', 'Calle de demostración');
  enter(byPhone(), '900000010');
  save();
  await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
  expect(saveSale.mock.calls[0][0]).toMatchObject({ origen_datos_cliente: 'reniec_demo', phone: '900000010' });
});

it('ignora una respuesta tardía y limpia el contacto al reemplazar un DNI completo', async () => {
  const first = deferred<ClientDniMatch>();
  consultarClienteDni.mockReturnValueOnce(first.promise).mockResolvedValueOnce(cachedClient);
  render(<SaleForm {...props}/>);
  enter(byName(), 'Datos del primer cliente');
  enter(byPhone(), '900000010');
  enter(byDocument(), '99990010');
  expect(byName()).toHaveProperty('value', 'Datos del primer cliente');
  await waitFor(() => expect(consultarClienteDni).toHaveBeenCalledTimes(1));
  enter(byDocument(), '99990001');
  expect(byName()).toHaveProperty('value', '');
  expect(byPhone()).toHaveProperty('value', '');
  await screen.findByText(/Cliente registrado/);
  expect(consultarClienteDni.mock.calls[0][1].aborted).toBe(true);
  await act(async () => { first.resolve(demoClient); });
  expect(byName()).toHaveProperty('value', cachedClient.nombre_completo);
  expect(byPhone()).toHaveProperty('value', cachedClient.telefono);
});

it.each([
  { respuesta: () => Promise.resolve(null), aviso: 'DNI no encontrado' },
  { respuesta: () => Promise.reject(new Error('Conexión interrumpida')), aviso: 'No se pudo consultar el DNI' },
])('admite el registro manual cuando aparece $aviso', async ({ respuesta, aviso }) => {
  consultarClienteDni.mockImplementationOnce(respuesta);
  render(<SaleForm {...props}/>);
  enter(screen.getByLabelText(/Plan contratado/), plan.id);
  enter(byDocument(), '12345678');
  await screen.findByText(new RegExp(aviso));
  enter(byName(), 'Cliente ficticio manual');
  enter(byPhone(), '900000099');
  save();
  await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
  expect(saveSale.mock.calls[0][0]).toMatchObject({ origen_datos_cliente: 'manual' });
});

it('permite guardar antes de que termine la consulta si los campos ya están completos', async () => {
  consultarClienteDni.mockReturnValueOnce(deferred<ClientDniMatch>().promise);
  render(<SaleForm {...props}/>);
  enter(screen.getByLabelText(/Plan contratado/), plan.id);
  enter(byDocument(), '99990001');
  await waitFor(() => expect(consultarClienteDni).toHaveBeenCalledTimes(1));
  enter(byName(), 'Cliente ficticio manual');
  enter(byPhone(), '900000099');
  save();
  await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
  expect(saveSale.mock.calls[0][0]).toMatchObject({ origen_datos_cliente: 'manual' });
});

it('omite DNI incompleto y CE, y restaura un borrador sin repetir la consulta', async () => {
  vi.useFakeTimers();
  try {
    const view = render(<SaleForm {...props}/>);
    enter(byDocument(), '9999');
    await act(async () => { await vi.advanceTimersByTimeAsync(500); });
    enter(screen.getByLabelText(/Tipo de documento/), 'CE');
    enter(byDocument(), '000012345');
    await act(async () => { await vi.advanceTimersByTimeAsync(500); });
    expect(consultarClienteDni).not.toHaveBeenCalled();
    enter(screen.getByLabelText(/Tipo de documento/), 'DNI');
    enter(byDocument(), '99990001');
    enter(byName(), 'Nombre guardado en borrador');
    enter(byPhone(), '900000099');
    view.unmount();
    render(<SaleForm {...props}/>);
    await act(async () => { await vi.advanceTimersByTimeAsync(500); });
    expect(consultarClienteDni).not.toHaveBeenCalled();
    expect(byName()).toHaveProperty('value', 'Nombre guardado en borrador');
    expect(byPhone()).toHaveProperty('value', '900000099');
  } finally {
    vi.useRealTimers();
  }
});
