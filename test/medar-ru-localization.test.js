'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {translateText} = require('../assets/medar-i18n');

test('delivery labels translate whole words, region names and changing amounts', () => {
  for (const [uk, ru] of [
    ['Київська обл.', 'Киевская обл.'],
    ['Львівська обл.', 'Львовская обл.'],
    ['Відділення №2 (до 30 кг на одне місце)', 'Отделение №2 (до 30 кг на одно место)'],
    ['Додайте ще на 758 ₴ для безкоштовної доставки НП / УП', 'Добавьте ещё на 758 ₴ для бесплатной доставки НП / УП'],
    ['Сьогодні до 17:00', 'Сегодня до 17:00'],
    ['Доставка (Самовивіз)', 'Доставка (Самовывоз)']
  ]) {
    assert.equal(translateText(uk, 'ru'), ru);
    assert.equal(translateText(uk, 'uk'), uk);
  }
});

test('compound labels use the same translations as product names and page headings', () => {
  assert.equal(translateText('Додано у кошик: Горіхи в меді акації', 'ru'), 'Добавлено в корзину: Орехи в меду акации');
  assert.equal(translateText('Договір публічної оферти | Медова крамничка «Медар»', 'ru'),
    'Договор публичной оферты | Медовая лавка «Медар»');
});
