import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sale, supervisor } from './fixtures';

const harness = vi.hoisted(() => ({ getSaleHistory: vi.fn(), reviewSale: vi.fn(), listAudit: vi.fn() }));
vi.mock('../src/lib/api', () => ({
  ApiError: class extends Error { constructor(message: string, public code?: string) { super(message); } },
  api: { getSaleHistory: harness.getSaleHistory, reviewSale: harness.reviewSale, listAudit: harness.listAudit },
}));
import { ApiError } from '../src/lib/api';
import SaleDetail from '../src/components/SaleDetail';
import SalesReports from '../src/components/SalesReports';

beforeEach(() => { vi.resetAllMocks(); harness.getSaleHistory.mockResolvedValue([]); harness.listAudit.mockResolvedValue([]); });
afterEach(cleanup);

describe('Recuperación de la interfaz', () => {
  it('permite actualizar un detalle en conflicto sin cerrarlo y revisa con la versión nueva', async () => {
    const onUpdated = vi.fn();
    const current = sale();
    const props = { sale: current, profile: supervisor, users: [supervisor], onClose: vi.fn(), onEdit: vi.fn(), onUpdated, onRefresh: vi.fn<() => Promise<boolean>>() };
    const view = render(<SaleDetail {...props}/>);
    props.onRefresh.mockImplementation(async () => { view.rerender(<SaleDetail {...props} sale={{ ...current, version: 2, client_name: 'Cliente actualizado' }}/>); return true; });
    harness.reviewSale.mockRejectedValueOnce(new ApiError('Otra persona modificó esta venta.', 'PT409'));
    fireEvent.click(screen.getByRole('button', { name: 'Validar venta' }));
    const refresh = await screen.findByRole('button', { name: 'Actualizar detalle' });
    expect((screen.getByRole('button', { name: 'Validar venta' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(refresh); await screen.findByText('Cliente actualizado');
    harness.reviewSale.mockResolvedValueOnce({ ...current, version: 3, status: 'validada' });
    fireEvent.click(screen.getByRole('button', { name: 'Validar venta' }));
    await waitFor(() => expect(harness.reviewSale).toHaveBeenLastCalledWith(current.id, 'validada', '', 2));
    await waitFor(() => expect(onUpdated).toHaveBeenCalledTimes(1));
  });
  it('mantiene disponible la recuperación del conflicto al cancelar una observación', async () => {
    const props = { sale: sale(), profile: supervisor, users: [supervisor], onClose: vi.fn(), onEdit: vi.fn(), onUpdated: vi.fn(), onRefresh: vi.fn().mockResolvedValue(true) };
    render(<SaleDetail {...props}/>);
    fireEvent.click(screen.getByRole('button', { name: 'Observar venta' }));
    fireEvent.change(screen.getByRole('textbox', { name: /Motivo de la observación/ }), { target: { value: 'Verificar los datos de contacto' } });
    harness.reviewSale.mockRejectedValueOnce(new ApiError('Otra persona modificó esta venta.', 'PT409'));
    fireEvent.click(screen.getByRole('button', { name: 'Enviar observación' }));
    await screen.findByRole('button', { name: 'Actualizar detalle' });
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar observación' }));
    expect(screen.getByRole('button', { name: 'Actualizar detalle' })).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Validar venta' }) as HTMLButtonElement).disabled).toBe(true);
  });
  it('expone el nuevo estado del detalle cuando recibe una versión actualizada', async () => {
    const props = { profile: supervisor, users: [supervisor], onClose: vi.fn(), onEdit: vi.fn(), onUpdated: vi.fn(), onRefresh: vi.fn().mockResolvedValue(true) };
    const view = render(<SaleDetail {...props} sale={sale()}/>);
    await screen.findByRole('button', { name: 'Validar venta' });
    view.rerender(<SaleDetail {...props} sale={sale({ version: 2, status: 'validada' })}/>);
    expect(screen.queryByRole('button', { name: 'Validar venta' })).toBeNull();
    expect(screen.getByText('La venta se actualizó. Revisa los datos actuales antes de continuar.')).toBeTruthy();
  });
  it('recupera el indicador de correcciones después de un fallo temporal de auditoría', async () => {
    harness.listAudit.mockRejectedValueOnce(new Error('Fallo temporal'));
    const current = sale();
    const props = { mode: 'reportes' as const, profile: supervisor, users: [supervisor], onOpen: vi.fn(), onNew: vi.fn() };
    const view = render(<SalesReports {...props} sales={[current]}/>);
    await screen.findByText('No disponible');
    harness.listAudit.mockResolvedValueOnce([{ id: 'audit', sale_id: current.id, actor_id: supervisor.id, action: 'venta_corregida', details: { before: { status: 'observada' } }, created_at: current.created_at }]);
    view.rerender(<SalesReports {...props} sales={[{ ...current, version: 2 }]}/>);
    await waitFor(() => expect(screen.getByText('Registros corregidos').closest('article')?.textContent).toContain('100%'));
    expect(screen.queryByText('No disponible')).toBeNull();
  });
});
