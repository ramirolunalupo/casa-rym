'use client';

import { useMemo, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { useDatos, nombreRubro } from './Datos';
import { Modal, useAviso } from './Ui';
import { Gasto, Rubro } from '@/lib/tipos';
import { ars, usd } from '@/lib/formato';

const num = (n: number) => Math.round(Number(n) || 0).toLocaleString('es-AR');

type Modo = 'proveedor' | 'rubro';

/** Una entrega: todo lo pagado el mismo día al mismo destino, en una sola línea. */
type Entrega = {
  clave: string;
  fecha: string;
  concepto: string;
  contexto: string;
  ars: number;        // lo entregado en pesos
  usd: number;        // lo entregado en dólares
  totalARS: number;   // valuación total en pesos
  totalUSD: number;   // valuación total en dólares
  tc: number;         // cambio efectivo de la entrega
  gastos: Gasto[];
  conciliada: boolean;
  /** true si las patas de la entrega no comparten el mismo cambio */
  tcMezclado: boolean;
};

function agrupar(gastos: Gasto[], etiqueta: (g: Gasto) => string): Entrega[] {
  const mapa = new Map<string, Entrega>();

  gastos.forEach((g) => {
    const ctx = etiqueta(g);
    const k = `${g.fecha}|${ctx}|${g.tipo}`;
    if (!mapa.has(k)) {
      mapa.set(k, {
        clave: k, fecha: g.fecha, concepto: '', contexto: ctx,
        ars: 0, usd: 0, totalARS: 0, totalUSD: 0, tc: 0,
        gastos: [], conciliada: true, tcMezclado: false,
      });
    }
    const e = mapa.get(k)!;
    e.gastos.push(g);
    if (g.moneda === 'ARS') e.ars += Number(g.monto);
    else e.usd += Number(g.monto);
    e.totalARS += Number(g.monto_ars);
    e.totalUSD += Number(g.monto_usd);
    if (!g.conciliado) e.conciliada = false;
  });

  return [...mapa.values()]
    .map((e) => {
      e.tc = e.totalUSD > 0 ? e.totalARS / e.totalUSD : 0;
      e.tcMezclado = e.gastos.length > 1
        && e.usd > 0
        && new Set(e.gastos.map((g) => Math.round(Number(g.tc) * 100))).size > 1;
      // El concepto más informativo de la entrega, sin repetir
      const vistos = new Set<string>();
      const textos: string[] = [];
      e.gastos.forEach((g) => {
        const d = (g.detalle || '').trim();
        if (!d) return;
        const norm = d.toLowerCase();
        if ([...vistos].some((v) => v.includes(norm) || norm.includes(v))) return;
        vistos.add(norm);
        textos.push(d);
      });
      e.concepto = textos.join(' · ');
      return e;
    })
    .sort((a, b) => (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : 0));
}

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
  const { gastos, rubros, presupuesto, cuotas, tcRef, config, recargar } = useDatos();
  const avisar = useAviso();
  const [modo, setModo] = useState<Modo>('proveedor');
  const [abierta, setAbierta] = useState<string | null>(null);
  const tc = tcRef;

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

  /**
   * Fija el total en pesos de una entrega. El proveedor pide un número redondo
   * y parte se paga en dólares, así que el cambio sale de ahí:
   * tc = (total − pesos) / dólares.
   */
  const fijarTotal = async (e: Entrega, totalARS: number) => {
    if (e.usd <= 0) { avisar('Esa entrega no tiene dólares para ajustar.', true); return; }
    const tc = (totalARS - e.ars) / e.usd;
    if (!(tc > 0)) {
      avisar('Con ese total el cambio daría cero o negativo. Revisá el número.', true);
      return;
    }
    const { error } = await supabase
      .from('obra_gastos')
      .update({ tc: Math.round(tc * 10000) / 10000, updated_at: new Date().toISOString() })
      .in('id', e.gastos.map((g) => g.id));
    if (error) { avisar(error.message, true); return; }
    avisar(`Total ${ars(totalARS)} · cambio ${ars(tc)}`);
    await recargar();
  };

  const marcarVarios = async (gs: Gasto[], valor: boolean) => {
    const ids = gs.filter((g) => g.conciliado !== valor).map((g) => g.id);
    if (!ids.length) return;
    const { error } = await supabase
      .from('obra_gastos')
      .update({ conciliado: valor, conciliado_at: valor ? new Date().toISOString() : null })
      .in('id', ids);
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
        onMarcarVarios={marcarVarios}
        onMarcarTodos={marcarTodos}
        onFijarTotal={fijarTotal}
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
  cuenta, modo, proyecto, rubros, onVolver, onMarcar, onMarcarVarios, onMarcarTodos,
  onFijarTotal,
}: {
  cuenta: Cuenta;
  modo: Modo;
  proyecto: string;
  rubros: Rubro[];
  onVolver: () => void;
  onMarcar: (g: Gasto, v: boolean) => void;
  onMarcarVarios: (gs: Gasto[], v: boolean) => void;
  onMarcarTodos: (c: Cuenta, v: boolean) => void;
  onFijarTotal: (e: Entrega, total: number) => void;
}) {
  const [desglosado, setDesglosado] = useState(false);
  const [ajustando, setAjustando] = useState<Entrega | null>(null);
  const hoy = new Date().toLocaleDateString('es-AR');
  const todosTildados = cuenta.conciliados === cuenta.gastos.length;
  const faltaConciliar = cuenta.gastos
    .filter((g) => !g.conciliado)
    .reduce((a, g) => a + Number(g.monto_usd), 0);

  // Si toda la cuenta cae en un mismo rubro (o un mismo proveedor), va en el
  // encabezado y no se repite en cada fila.
  const etiqueta = (g: Gasto) =>
    modo === 'proveedor' ? nombreRubro(rubros, g.rubro_id) : (g.proveedor || '—');
  const otros = cuenta.gastos.map(etiqueta);
  const unico = otros.every((x) => x === otros[0]) ? otros[0] : null;

  const entregas = agrupar(cuenta.gastos, etiqueta);
  const agrupo = entregas.length < cuenta.gastos.length;

  return (
    <section className="pantalla hoja">
      <div className="acciones-hoja no-print">
        <button className="btn sec mini" onClick={onVolver}>← Volver</button>
        <button className="btn sec mini" onClick={() => onMarcarTodos(cuenta, !todosTildados)}>
          {todosTildados ? 'Destildar todos' : 'Tildar todos'}
        </button>
        {agrupo && (
          <button className="btn sec mini" onClick={() => setDesglosado(!desglosado)}>
            {desglosado ? 'Agrupar por entrega' : 'Ver pago por pago'}
          </button>
        )}
        <button className="btn mini imprimir" onClick={() => window.print()}>
          Imprimir resumen
        </button>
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
              <th className="n">Pesos</th>
              <th className="n">Dólares</th>
              <th className="n">Cambio</th>
              <th className="n">Total $</th>
              <th className="n">Total US$</th>
            </tr>
          </thead>
          <tbody>
            {desglosado
              ? cuenta.gastos.map((g) => (
                <tr key={g.id} className={g.conciliado ? 'fila-ok' : undefined}>
                  <td className="col-ok">
                    <input
                      type="checkbox" checked={g.conciliado}
                      onChange={(e) => onMarcar(g, e.target.checked)}
                      aria-label={`Conciliar pago del ${g.fecha}`}
                    />
                  </td>
                  <td className="nowrap">{g.fecha.split('-').reverse().join('/')}</td>
                  <td>
                    {g.detalle || <span className="d">sin detalle</span>}
                    <div className="d">
                      {!unico && <>{etiqueta(g)} · </>}
                      {g.tipo}{g.medio_pago ? ` · ${g.medio_pago}` : ''}
                    </div>
                  </td>
                  <td className="n">{g.moneda === 'ARS' ? num(g.monto) : '—'}</td>
                  <td className="n">{g.moneda === 'USD' ? num(g.monto) : '—'}</td>
                  <td className="n">{num(g.tc)}</td>
                  <td className="n">{num(g.monto_ars)}</td>
                  <td className="n">{num(g.monto_usd)}</td>
                </tr>
              ))
              : entregas.map((e) => (
                <tr key={e.clave} className={e.conciliada ? 'fila-ok' : undefined}>
                  <td className="col-ok">
                    <input
                      type="checkbox" checked={e.conciliada}
                      onChange={(ev) => onMarcarVarios(e.gastos, ev.target.checked)}
                      aria-label={`Conciliar entrega del ${e.fecha}`}
                    />
                  </td>
                  <td className="nowrap">{e.fecha.split('-').reverse().join('/')}</td>
                  <td>
                    {e.concepto || <span className="d">sin detalle</span>}
                    <div className="d">
                      {!unico && <>{e.contexto} · </>}
                      {e.gastos[0].tipo}
                      {e.gastos.length > 1 && ` · ${e.gastos.length} pagos`}
                      {e.tcMezclado && (
                        <> · <span className="neg">dos tasas distintas</span></>
                      )}
                    </div>
                  </td>
                  <td className="n">{e.ars > 0 ? num(e.ars) : '—'}</td>
                  <td className="n">{e.usd > 0 ? num(e.usd) : '—'}</td>
                  <td className="n">{num(e.tc)}</td>
                  <td className="n">
                    {e.usd > 0 ? (
                      <button
                        className="ajustable"
                        onClick={() => setAjustando(e)}
                        title="Fijar el total acordado en pesos"
                      >
                        {num(e.totalARS)}
                      </button>
                    ) : num(e.totalARS)}
                  </td>
                  <td className="n">{num(e.totalUSD)}</td>
                </tr>
              ))}
          </tbody>
          <tfoot>
            <tr>
              <td className="col-ok" />
              <td colSpan={2}>Total</td>
              <td className="n">{cuenta.ars > 0 ? num(cuenta.ars) : '—'}</td>
              <td className="n">{cuenta.usd > 0 ? num(cuenta.usd) : '—'}</td>
              <td className="n">
                {cuenta.totalUSD > 0
                  ? num(cuenta.gastos.reduce((a, g) => a + Number(g.monto_ars), 0) / cuenta.totalUSD)
                  : '—'}
              </td>
              <td className="n">
                {num(cuenta.gastos.reduce((a, g) => a + Number(g.monto_ars), 0))}
              </td>
              <td className="n">{num(cuenta.totalUSD)}</td>
            </tr>
          </tfoot>
        </table>

        <div className="hoja-pie">
          <div>
            Conciliados {cuenta.conciliados} de {cuenta.gastos.length} pagos
            {!desglosado && agrupo && ` en ${entregas.length} entregas`}.
            {faltaConciliar > 0 && <> Falta revisar {usd(faltaConciliar)}.</>}
          </div>
          <div className="d">
            Cada entrega está valuada al tipo de cambio de la operación con la que se fondeó.
            Cuando una entrega combina pesos y dólares, el cambio que figura es el promedio
            de esa entrega. Los importes en dólares quedan congelados a la fecha del pago.
          </div>
          <div className="firmas">
            <span>Firma {cuenta.nombre}</span>
            <span>Firma {proyecto}</span>
          </div>
        </div>
      </div>

      {ajustando && (
        <AjustarTotal
          entrega={ajustando}
          onCerrar={() => setAjustando(null)}
          onGuardar={(total) => { onFijarTotal(ajustando, total); setAjustando(null); }}
        />
      )}
    </section>
  );
}

function AjustarTotal({
  entrega, onCerrar, onGuardar,
}: {
  entrega: Entrega;
  onCerrar: () => void;
  onGuardar: (total: number) => void;
}) {
  const [valor, setValor] = useState(String(Math.round(entrega.totalARS)));
  const total = parseFloat(valor) || 0;
  const tc = entrega.usd > 0 ? (total - entrega.ars) / entrega.usd : 0;

  return (
    <Modal
      titulo="Total acordado de la entrega"
      onCerrar={onCerrar}
      onGuardar={() => onGuardar(total)}
    >
      <div className="hint">
        Entrega del {entrega.fecha.split('-').reverse().join('/')}:
        {' '}{ars(entrega.ars)} en pesos y {usd(entrega.usd)} en dólares.
        Escribí el total redondo que acordaron y el cambio sale de ahí.
      </div>

      <label>Total en pesos</label>
      <input
        type="number" step="1000" value={valor} autoFocus
        onChange={(ev) => setValor(ev.target.value)}
      />

      <div className={tc > 0 ? 'conv' : 'conv malo'}>
        {tc > 0
          ? <>Los {usd(entrega.usd)} quedan a {ars(tc)} · total {usd(entrega.ars / tc + entrega.usd)}</>
          : 'Con ese total el cambio daría cero o negativo.'}
      </div>
    </Modal>
  );
}
