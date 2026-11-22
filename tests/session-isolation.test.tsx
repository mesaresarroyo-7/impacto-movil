import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Session } from '@supabase/supabase-js';
import type { Profile, Sale } from '../src/lib/types';
import { advisor, deferred, sale, supervisor } from './fixtures';

const harness = vi.hoisted(() => ({
  user: null as Profile | null,
  listener: undefined as undefined | ((event: string, session: Session | null) => void),
  channels: [] as Array<{ active: boolean; callbacks: Record<string, (payload?: unknown) => void> }>,
  getSession: vi.fn(), getProfile: vi.fn(), listSales: vi.fn(), listPlans: vi.fn(), listUsers: vi.fn(), signOut: vi.fn(),
}));
vi.mock('../src/lib/api', () => ({ api: {
  getSession: harness.getSession, getProfile: harness.getProfile, listSales: harness.listSales, listPlans: harness.listPlans, listUsers: harness.listUsers, signOut: harness.signOut,
  onAuthStateChange: (listener: typeof harness.listener) => { harness.listener = listener; return { unsubscribe: vi.fn() }; },
} }));
vi.mock('../src/lib/supabase', () => ({ supabase: {
  channel: () => {
    const value = { active: true, callbacks: {} as Record<string, (payload?: unknown) => void>, on: (_type: string, filter: { table?: string }, callback: (payload?: unknown) => void) => { value.callbacks[filter.table ?? '*'] = callback; return value; }, subscribe: () => value };
    harness.channels.push(value); return value;
  },
  removeChannel: (channel: { active: boolean }) => { channel.active = false; },
} }));
vi.mock('../src/components/Auth', () => ({ default: () => <h1>Acceso de prueba</h1> }));
vi.mock('../src/components/Dashboard', () => ({ default: ({ sales, profile, onOpen, onNew }: { sales: Sale[]; profile: Profile; onOpen: (sale: Sale) => void; onNew: () => void }) => <section><h1>{profile.full_name}</h1>{sales.map(item => <span key={item.id}>{item.client_name}</span>)}<button onClick={() => onOpen(sales[0])}>Abrir detalle de prueba</button><button onClick={onNew}>Abrir formulario de prueba</button></section> }));
vi.mock('../src/components/SaleDetail', () => ({ default: ({ sale, onEdit }: { sale: Sale; onEdit: (sale: Sale) => void }) => <section data-testid="detail">{sale.client_name} versión {sale.version}<button onClick={() => onEdit(sale)}>Editar detalle de prueba</button></section> }));
vi.mock('../src/components/SaleForm', () => ({ default: ({ sale }: { sale: Sale | null }) => <section data-testid="form">Borrador {sale?.client_name || 'nuevo'} versión {sale?.version || 0}</section> }));
vi.mock('../src/components/SalesReports', () => ({ default: () => null }));
vi.mock('../src/components/Administration', () => ({ default: () => null }));
import App from '../src/App';
function session(user: Profile): Session { return { user: { id: user.id } } as Session; }
function changeUser(user: Profile | null) {
  harness.user = user;
  harness.listener?.(user ? 'SIGNED_IN' : 'SIGNED_OUT', user ? session(user) : null);
}
async function openApp() { render(<App/>); await screen.findByText('Cliente privado A'); }
function realtime(table: string) {
  const payload = { table, new: {} };
  harness.channels.filter(channel => channel.active).forEach(({ callbacks }) => {
    callbacks[table]?.(payload);
    callbacks['*']?.(payload);
  });
}
beforeEach(() => {
  vi.resetAllMocks(); harness.user = supervisor; harness.channels = []; harness.listener = undefined;
  harness.getSession.mockImplementation(async () => harness.user ? session(harness.user) : null);
  harness.getProfile.mockImplementation(async () => harness.user);
  harness.listSales.mockImplementation(async () => harness.user?.id === supervisor.id ? [sale()] : [sale({ id: 'sale-b', client_name: 'Cliente de B', advisor_id: advisor.id })]);
  harness.listPlans.mockResolvedValue([]); harness.listUsers.mockResolvedValue([supervisor, advisor]);
});
afterEach(cleanup);

describe('Aislamiento del espacio autenticado', () => {
  it('elimina el detalle privado al cerrar sesión desde otra pestaña y entrar con otra cuenta', async () => {
    await openApp(); fireEvent.click(screen.getByText('Abrir detalle de prueba'));
    expect((await screen.findByTestId('detail')).textContent).toContain('Cliente privado A');
    act(() => changeUser(null)); expect(screen.queryByTestId('detail')).toBeNull();
    act(() => changeUser(advisor)); await screen.findByText('Cliente de B');
    expect(screen.queryByTestId('detail')).toBeNull(); expect(screen.queryByText('Cliente privado A')).toBeNull();
  });
  it('también reinicia un formulario si sale y entra la misma cuenta dentro del mismo ciclo', async () => {
    await openApp(); fireEvent.click(screen.getByText('Abrir formulario de prueba')); await screen.findByTestId('form');
    act(() => { changeUser(null); changeUser(supervisor); });
    await screen.findByText('Cliente privado A'); expect(screen.queryByTestId('form')).toBeNull();
  });
  it('descarta una consulta privada tardía de la identidad anterior', async () => {
    await openApp(); const previous = deferred<Sale[]>(); harness.listSales.mockReturnValueOnce(previous.promise);
    fireEvent.click(screen.getByLabelText('Actualizar información'));
    act(() => changeUser(advisor)); await screen.findByText('Cliente de B');
    await act(async () => { previous.resolve([sale({ client_name: 'Respuesta privada tardía' })]); await previous.promise; });
    expect(screen.queryByText('Respuesta privada tardía')).toBeNull(); expect(screen.getByText('Cliente de B')).toBeTruthy();
  });
  it('descarta un perfil tardío de la identidad anterior', async () => {
    const previous = deferred<Profile>(); harness.getProfile.mockReturnValueOnce(previous.promise);
    render(<App/>); await waitFor(() => expect(harness.getProfile).toHaveBeenCalledTimes(1));
    act(() => changeUser(advisor)); await screen.findByText('Cliente de B');
    await act(async () => { previous.resolve(supervisor); await previous.promise; });
    expect(screen.queryByRole('heading', { name: supervisor.full_name })).toBeNull(); expect(screen.getByRole('heading', { name: advisor.full_name })).toBeTruthy();
  });
  it('un getSession inicial tardío no revierte un evento de autenticación más reciente', async () => {
    const previous = deferred<Session>(); harness.getSession.mockReturnValueOnce(previous.promise);
    render(<App/>); act(() => changeUser(advisor)); await screen.findByText('Cliente de B');
    await act(async () => { previous.resolve(session(supervisor)); await previous.promise; });
    expect(screen.queryByRole('heading', { name: supervisor.full_name })).toBeNull(); expect(screen.getByText('Cliente de B')).toBeTruthy();
  });
  it('refresca el detalle abierto desde tiempo real y conserva el formulario que ya se está editando', async () => {
    await openApp(); fireEvent.click(screen.getByText('Abrir detalle de prueba')); await screen.findByTestId('detail');
    harness.listSales.mockResolvedValue([sale({ version: 2, client_name: 'Datos actualizados' })]); act(() => realtime('sales'));
    await waitFor(() => expect(screen.getByTestId('detail').textContent).toContain('Datos actualizados versión 2'));
    fireEvent.click(screen.getByText('Editar detalle de prueba')); await screen.findByTestId('form');
    harness.listSales.mockResolvedValue([sale({ version: 3, client_name: 'Cambio de otra persona' })]); act(() => realtime('ventas'));
    await screen.findByText('Cambio de otra persona');
    expect(screen.getByTestId('form').textContent).toContain('Datos actualizados versión 2');
  });
});
