'use client';

import { useMemo, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { useDatos, nombreRubro } from './Datos';
import { useAviso } from './Ui';
import { Gasto, Rubro } from '@/lib/tipos';
import { ars, usd } from '@/lib/formato';

type Modo = 'proveedor' | 'rubro';

type Cuenta = {
  clave: string;
  nombre: string;
  gastos: Gasto[];
  ars: number;
  usd: number;
  totalUSD: number;
  conciliados: number;
  presuUSD: number;
  pendUSD: number;
};

export default function Cuentas() {
  const { gastos, rubros, presupuesto, cuotas, fx, config, recargar } = useDatos();
  const avisar = useAviso();
  const [modo, setModo] = useState<Modo>('proveedor');
  const [abierta, setAbierta] = useState<string | null>(null);
  const tc = fx.length ? fx[fx.length - 1].tc : 0;

  const cuentas = useMemo<Cuenta[]>(() => {
    const mapa = new Map<string, Cuenta>();

    const clavePara = (g: Gasto) =>
      modo === 'proveedor'
        ? (g.proveedor || '— sin proveedor —')
        : nombreRubro(rubros, g.rubro_id);

    gastos.forEach((g) => {
      const k = clavePara(g);
      if (!mapa.has(k)) {
        mapa.set(k, {
          clave: k, nombre: k, gastos: [], ars: 0, usd: 0,
          totalUSD: 0, conciliados: 0, presuUSD: 0, pendUSD: 0,
        });
      }
      const c = mapa.get(k)!;
      c.gastos.push(g);
      if (g.moneda === 'ARS') c.ars += Number(g.monto);
      else c.usd += Number(g.monto);
      c.totalUSD += Number(g.monto_usd);
      if (g.conciliado) c.conciliados++;
    });

    // presupuesto y cuotas pendientes, cuando agrupamos por rubro
    if (modo === 'rubro') {
      presupuesto.forEach((p) => {
        const k = nombreRubro(rubros, p.rubro_id);
        const c = mapa.get(k);
        if (c) c.presuUSD += p.moneda === 'USD' ? p.monto : tc ? p.monto / tc : 0;
      });
    }
    cuotas.filter((q) => q.estado === 'Pendiente').forEach((q) => {
      const k = modo === 'proveedor'
        ? (q.proveedor || '— sin proveedor —')
        : nombreRubro(rubros, q.rubro_id);
      const c = mapa.get(k);
      if (c) c.pendUSD += q.moneda === 'USD' ? q.monto : tc ? q.monto / tc : 0;
    });

    return [...mapa.values()]
      .map((c) => {
        c.gastos.sort((a, b) => (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : a.id - b.id));
        return c;
      })
      .sort((a, b) => b.totalUSD - a.totalUSD);
  }, [gastos, rubros, presupuesto, cuotas, modo, tc]);

  const sel = cuentas.find((c) => c.clave === abierta) || null;

  const marcar = async (g: Gasto, valor: boolean) => {
    const { error } = await supabase
      .from('obra_gastos')
      .update({ conciliado: valor, conciliado_at: valor ? new Date().toISOString() : null })
      .eq('id', g.id);
    if (error) { avisar(error.message, true); return; }
    await recargar();
  };

  const marcarTodos = async (c: Cuenta, valor: boolean) => {
    const ids = c.gastos.filter((g) => g.conciliado !== valor).map((g) => g.id);
    if (!ids.length) return;
    const { error } = await supabase
      .from('obra_gastos')
      .update({ conciliado: valor, conciliado_at: valor ? new Date().toISOString() : null })
      .in('id', ids);
    if (error) { avisar(error.message, true); return; }
    avisar(valor ? `${ids.length} pagos marcados` : `${ids.length} pagos desmarcados`);
    await recargar();
  };

  if (sel) {
    return (
      <Detalle
        cuenta={sel}
        modo={modo}
        proyecto={config.proyecto}
        rubros={rubros}
        onVolver={() => setAbierta(null)}
        onMarcar={marcar}
        onMarcarTodos={marcarTodos}
      />
    );
  }

  return (
    <section className="pantalla">
      <div className="card">
        <h2>Resumen de cuentas <span className="sub">para revisar con cada uno</span></h2>
        <div className="seg">
          <button type="button" aria-pressed={modo === 'proveedor'} onClick={() => setModo('proveedor')}>
            Por proveedor
          </button>
          <button type="button" aria-pressed={modo === 'rubro'} onClick={() => setModo('rubro')}>
            Por rubro
          </button>
        </div>
        <div className="hint">
          Tocá uno para ver el detalle de cada pago, tildar lo que ya conciliaste e imprimirlo.
        </div>
      </div>

      <div className="card">
        {!cuentas.length ? (
          <div className="vacio">Todavía no hay gastos cargados.</div>
        ) : (
          cuentas.map((c) => {
            const todos = c.conciliados === c.gastos.length;
            return (
              <button className="item" key={c.clave} onClick={() => setAbierta(c.clave)}>
                <div>
                  <div className="t">
                    {c.nombre}{' '}
                    {todos
                      ? <span className="chip">conciliado</span>
                      : c.conciliados > 0
                        ? <span className="chip pronto">{c.conciliados} de {c.gastos.length}</span>
                        : null}
                  </div>
                  <div className="d">
                    {c.gastos.length} {c.gastos.length === 1 ? 'pago' : 'pagos'}
                    {c.ars > 0 && ` · ${ars(c.ars)}`}
                    {c.usd > 0 && ` · ${usd(c.usd)}`}
                    {c.pendUSD > 0 && ` · ${usd(c.pendUSD)} en cuotas`}
                  </div>
                </div>
                <div className="m">
                  {usd(c.totalUSD)}
                  {modo === 'rubro' && c.presuUSD > 0 && (
                    <div className="d">de {usd(c.presuUSD)}</div>
                  )}
                </div>
              </button>
            );
          })
        )}
      </div>
    </section>
  );
}

function Detalle({
  cuenta, modo, proyecto, rubros, onVolver, onMarcar, onMarcarTodos,
}: {
  cuenta: Cuenta;
  modo: Modo;
  proyecto: string;
  rubros: Rubro[];
  onVolver: () => void;
  onMarcar: (g: Gasto, v: boolean) => void;
  onMarcarTodos: (c: Cuenta, v: boolean) => void;
}) {
  const hoy = new Date().toLocaleDateString('es-AR');
  const todosTildados = cuenta.conciliados === cuenta.gastos.length;
  const faltaConciliar = cuenta.gastos
    .filter((g) => !g.conciliado)
    .reduce((a, g) => a + Number(g.monto_usd), 0);

  // Si toda la cuenta cae en un mismo rubro (o un mismo proveedor), va en el
  // encabezado y no se repite en cada fila.
  const otros = cuenta.gastos.map((g) =>
    modo === 'proveedor' ? nombreRubro(rubros, g.rubro_id) : (g.proveedor || '—'));
  const unico = otros.every((x) => x === otros[0]) ? otros[0] : null;

  return (
    <section className="pantalla hoja">
      <div className="acciones-hoja no-print">
        <button className="btn sec mini" onClick={onVolver}>← Volver</button>
        <button className="btn sec mini" onClick={() => onMarcarTodos(cuenta, !todosTildados)}>
          {todosTildados ? 'Destildar todos' : 'Tildar todos'}
        </button>
        <button className="btn mini" onClick={() => window.print()}>Imprimir</button>
      </div>

      <div className="card hoja-card">
        <div className="hoja-head">
          <div>
            <div className="hoja-kicker">{proyecto} · resumen de cuenta</div>
            <h2 className="hoja-titulo">{cuenta.nombre}</h2>
            <div className="hoja-meta">
              {modo === 'proveedor' ? 'Proveedor' : 'Rubro'}
              {unico && ` · ${unico}`} · emitido el {hoy}
            </div>
          </div>
          <div className="hoja-total">
            <div className="hoja-total-lbl">Total pagado</div>
            <div className="hoja-total-val">{usd(cuenta.totalUSD)}</div>
          </div>
        </div>

        <div className="hoja-sumario">
          <div>
            <span className="d">Pagado en pesos</span>
            <b>{cuenta.ars > 0 ? ars(cuenta.ars) : '—'}</b>
          </div>
          <div>
            <span className="d">Pagado en dólares</span>
            <b>{cuenta.usd > 0 ? usd(cuenta.usd) : '—'}</b>
          </div>
          <div>
            <span className="d">Pagos</span>
            <b>{cuenta.gastos.length}</b>
          </div>
          {modo === 'rubro' && cuenta.presuUSD > 0 && (
            <div>
              <span className="d">Presupuestado</span>
              <b>{usd(cuenta.presuUSD)}</b>
            </div>
          )}
          {cuenta.pendUSD > 0 && (
            <div>
              <span className="d">Pendiente en cuotas</span>
              <b>{usd(cuenta.pendUSD)}</b>
            </div>
          )}
        </div>

        <table className="tabla-hoja">
          <thead>
            <tr>
              <th className="col-ok">OK</th>
              <th>Fecha</th>
              <th>Concepto</th>
              <th className="n">Moneda</th>
              <th className="n">Monto</th>
              <th className="n">Cambio</th>
              <th className="n">Pesos</th>
              <th className="n">Dólares</th>
            </tr>
          </thead>
          <tbody>
            {cuenta.gastos.map((g) => (
              <tr key={g.id} className={g.conciliado ? 'fila-ok' : undefined}>
                <td className="col-ok">
                  <input
                    type="checkbox"
                    checked={g.conciliado}
                    onChange={(e) => onMarcar(g, e.target.checked)}
                    aria-label={`Conciliar pago del ${g.fecha}`}
                  />
                </td>
                <td className="nowrap">{g.fecha.split('-').reverse().join('/')}</td>
                <td>
                  {g.detalle || <span className="d">sin detalle</span>}
                  <div className="d">
                    {!unico && (
                      <>{modo === 'proveedor' ? nombreRubro(rubros, g.rubro_id) : (g.proveedor || '—')} · </>
                    )}
                    {g.tipo}
                    {g.medio_pago ? ` · ${g.medio_pago}` : ''}
                  </div>
                </td>
                <td className="n">{g.moneda}</td>
                <td className="n">
                  {g.moneda === 'ARS'
                    ? Number(g.monto).toLocaleString('es-AR', { maximumFractionDigits: 0 })
                    : Number(g.monto).toLocaleString('es-AR', { maximumFractionDigits: 2 })}
                </td>
                <td className="n">{Number(g.tc).toLocaleString('es-AR', { maximumFractionDigits: 0 })}</td>
                <td className="n">{Math.round(Number(g.monto_ars)).toLocaleString('es-AR')}</td>
                <td className="n">{Math.round(Number(g.monto_usd)).toLocaleString('es-AR')}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td className="col-ok" />
              <td colSpan={3}>Total</td>
              <td className="n">{cuenta.ars > 0 ? Math.round(cuenta.ars).toLocaleString('es-AR') : ''}</td>
              <td className="n" />
              <td className="n">
                {Math.round(cuenta.gastos.reduce((a, g) => a + Number(g.monto_ars), 0)).toLocaleString('es-AR')}
              </td>
              <td className="n">{Math.round(cuenta.totalUSD).toLocaleString('es-AR')}</td>
            </tr>
          </tfoot>
        </table>

        <div className="hoja-pie">
          <div>
            Conciliados {cuenta.conciliados} de {cuenta.gastos.length} pagos.
            {faltaConciliar > 0 && <> Falta revisar {usd(faltaConciliar)}.</>}
          </div>
          <div className="d">
            Cada pago está valuado al tipo de cambio de la operación con la que se fondeó.
            Los importes en dólares quedan congelados a esa fecha.
          </div>
          <div className="firmas">
            <span>Firma {cuenta.nombre}</span>
            <span>Firma {proyecto}</span>
          </div>
        </div>
      </div>
    </section>
  );
}
