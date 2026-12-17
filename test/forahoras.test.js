import test from 'node:test';
import assert from 'node:assert/strict';
import { offWindows, windowText, alertConfig } from '../src/server/alertas.js';

// datas em UTC; em dezembro Espanha = UTC+1. 18/12/2026 é sexta-feira.
const W = [
  { days: [5, 6, 7], from: '00:00', to: '03:00' }, // sex, sáb, dom das 00 às 03
  { days: [7], from: '23:00', to: '00:00' },       // domingo das 23 à meia-noite
  { days: [5], from: '23:00', to: '03:00' },       // sexta 23:00 → sábado 03:00
];

test('fora de horas: janelas por dia e hora (hora de Espanha, a que passa da meia-noite pertence ao dia em que começa, podem sobrepor-se)', () => {
  assert.deepEqual(offWindows('2026-12-18T00:30:00Z', W), [0]);    // sex 01:30
  assert.deepEqual(offWindows('2026-12-18T22:30:00Z', W), [2]);    // sex 23:30
  assert.deepEqual(offWindows('2026-12-18T23:30:00Z', W), [0, 2]); // sáb 00:30: as duas
  assert.deepEqual(offWindows('2026-12-20T22:30:00Z', W), [1]);    // dom 23:30
  assert.deepEqual(offWindows('2026-12-21T00:30:00Z', W), []);     // seg 01:30
  assert.deepEqual(offWindows('2026-12-17T01:00:00Z', W), []);     // qui 02:00
  assert.deepEqual(offWindows('2026-12-16T12:00:00Z', [{ days: [3], from: '00:00', to: '00:00' }]), [0]); // dia inteiro (qua)
  assert.deepEqual(W.map(windowText), ['Sex–Dom 00:00–03:00', 'Dom 23:00–24:00', 'Sex 23:00–03:00']);
  assert.equal(windowText({ days: [1, 2, 3, 4, 5, 6, 7], from: '22:00', to: '06:00' }), 'Todos os dias 22:00–06:00');
  assert.equal(windowText({ days: [6, 7], from: '00:00', to: '00:00' }), 'Sáb, Dom dia inteiro');
});

test('fora de horas: configuração antiga (das/às + fins de semana) passa a janelas', async () => {
  const db = { all: async () => [{ key: 'fora_horas', on_: 1, params: JSON.stringify({ from: '21:00', to: '05:00', weekend: 0 }), by_user: 'x', at: '' }] };
  const c = await alertConfig(db);
  assert.deepEqual(c.fora_horas.params, { windows: [{ name: 'Noite', days: [1, 2, 3, 4, 5, 6, 7], from: '21:00', to: '05:00' }] });
});
