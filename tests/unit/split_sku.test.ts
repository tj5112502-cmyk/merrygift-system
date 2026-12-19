// 履约看板按容量 / 款式：SKU 名里没写容量的老链接，用商品标题补容量；单卖配件不借标题容量
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { splitSku } from '../../src/app/fulfillment';

const T10 = 'Merry Gift- Eau de Parfum 10 mL | 2 Layer Parfum | Scent Like Your Natural Skin';

test('SKU 名有容量就用 SKU 名的', () => {
  assert.deepEqual(splitSku('21 Neon Sweetheart 10 mL + MerryGift Bag Charm', 'whatever 30ml'), { cap: '10 mL', style: '21 Neon Sweetheart' });
});

test('老链接 SKU 名没容量，用标题补', () => {
  assert.deepEqual(splitSku('21 Neon Sweetheart + MerryGift Bag Charm', T10), { cap: '10 mL', style: '21 Neon Sweetheart' });
  assert.deepEqual(splitSku('18 Boncengan Breeze', T10), { cap: '10 mL', style: '18 Boncengan Breeze' });
  assert.deepEqual(splitSku('Default', 'Parfum Original Maiden Anna EDP 30ml Tahan Lama'), { cap: '30 mL', style: 'Default' });
});

test('单卖配件不借标题容量', () => {
  assert.deepEqual(splitSku('MerryGift Bag Charm', 'MerryGift - 82 Surreal Peach 10 mL Unisex Fragrance'), { cap: null, style: 'MerryGift Bag Charm' });
  assert.equal(splitSku('GIFT BOX+ Paper Bag', T10).cap, null);
});

test('没有标题时和以前一样', () => {
  assert.deepEqual(splitSku('21 Neon Sweetheart + MerryGift Bag Charm'), { cap: null, style: '21 Neon Sweetheart' });
  assert.deepEqual(splitSku(null, T10), { cap: null, style: null });
});
