import { useEffect, useMemo, useState } from 'react';
import { ArrowDownToLine } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { inspectMeasurement, measurementCsv, type MeasurementRow } from '../lib/measurementReport';
import type { MeasurementPhase, Sale } from '../lib/types';
import './measurementExport.css';

interface ReportResult {
  phase: MeasurementPhase;
  run: string;
  rows?: MeasurementRow[];
  error?: string;
}

function download(rows: MeasurementRow[], phase: MeasurementPhase) {
  const date = rows.map(row => row.local_date).sort()[0].replaceAll('-', '');
  const url = URL.createObjectURL(new Blob([measurementCsv(rows)], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `${phase}_${date}.csv`;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function ReportSummary({ rows }: { rows: MeasurementRow[] }) {
  const stats = inspectMeasurement(rows);
  return <div className="measurement-result">
    <p><strong>{stats.completeSet ? '32 casos registrados' : `Muestra parcial · ${rows.length} de 32 registros`}</strong>
      {' · '}{stats.advisors} de 4 asesores · {stats.mobile} móviles · {stats.fixed} fijas</p>
    {stats.missing.length > 0 && <details><summary>Ver casos pendientes por asesor</summary>
      <ul>{stats.missing.map((advisor, index) =>
        <li key={index}>{advisor.name}: {advisor.cases.join(', ')}</li>
      )}</ul></details>}
    {stats.deviations.length > 0 && <details>
      <summary>Revisar diferencias con la guía ({stats.deviations.length})</summary>
      <ul>{stats.deviations.map(item => <li key={item.id}>{item.advisor} · {item.code} · {item.fields.join(', ')}</li>)}</ul>
    </details>}
    {stats.duplicates > 0 && <p>{stats.duplicates} registros repiten un caso del mismo asesor.</p>}
    {stats.incompleteTimes > 0 && <p>{stats.incompleteTimes} registros tienen tiempos o versión sin documentar.</p>}
    {stats.clockErrors > 0 && <p>{stats.clockErrors} registros tienen una apertura posterior al guardado. Revisa el reloj frente a la duración del navegador.</p>}
    {stats.mixedVersions && <p>Esta jornada contiene varias versiones de la aplicación.</p>}
  </div>;
}

export default function MeasurementExport({ sales }: { sales: Sale[] }) {
  const [phase, setPhase] = useState<MeasurementPhase>('preprueba');
  const [choice, setChoice] = useState('');
  const [result, setResult] = useState<ReportResult | null>(null);
  const [attempt, setAttempt] = useState(0);
  const runs = useMemo(() => [...new Set(sales
    .filter(sale => sale.measurement_phase === phase)
    .map(sale => sale.measurement_run)
    .filter((run): run is string => Boolean(run)))].sort(), [sales, phase]);
  const run = runs.includes(choice) ? choice : runs[0] ?? '';

  useEffect(() => {
    if (!run) return;
    const controller = new AbortController();
    setResult(null);
    async function load() {
      try {
        const { data, error } = await supabase.rpc('export_measurement_run', {
          p_phase: phase, p_run: run,
        }).abortSignal(controller.signal);
        if (controller.signal.aborted) return;
        if (error || !Array.isArray(data)) throw new Error();
        setResult({ phase, run, rows: data as MeasurementRow[] });
      } catch {
        if (!controller.signal.aborted) setResult({ phase, run, error: 'No se pudo consultar la jornada y su bitácora.' });
      }
    }
    void load();
    return () => controller.abort();
  }, [phase, run, sales, attempt]);

  const current = result?.phase === phase && result.run === run ? result : null;
  const rows = current?.rows;
  return <section className="panel sales-panel measurement-export" aria-label="Exportación del Anexo 4">
    <div className="sales-section-head"><div><h2>Medición del Anexo 4</h2>
      <p>Exporta los casos registrados en una misma fase y jornada, con sus tiempos y su bitácora.</p></div></div>
    <div className="filters">
      <label className="filter-select"><span>Fase de medición</span>
        <select value={phase} onChange={event => { setPhase(event.target.value as MeasurementPhase); setChoice(''); }}>
          <option value="preprueba">Preprueba</option><option value="posprueba">Posprueba</option>
        </select></label>
      <label className="filter-select"><span>Jornada de medición</span>
        <select value={run} onChange={event => setChoice(event.target.value)} disabled={!runs.length}>
          {!runs.length && <option value="">Sin jornadas registradas</option>}
          {runs.map(value => <option value={value} key={value}>{value}</option>)}
        </select></label>
      <button className="button secondary" disabled={!rows?.length} onClick={() => rows?.length && download(rows, phase)}>
        <ArrowDownToLine size={17}/> Descargar Anexo 4
      </button>
    </div>
    <div aria-live="polite">
      {!run && <p className="measurement-result">Las jornadas aparecen al guardar una venta con la opción de medición.</p>}
      {run && !current && <p className="measurement-result">Consultando la jornada…</p>}
      {current?.error && <div className="measurement-result" role="alert">{current.error}{' '}
        <button className="text-link" onClick={() => setAttempt(value => value + 1)}>Reintentar</button></div>}
      {rows && <ReportSummary rows={rows}/>}
    </div>
  </section>;
}
