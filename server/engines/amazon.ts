import crypto from 'node:crypto';
import { getDb, logAudit } from '../db/database.js';
import { compositeFuzzyScore } from './fuzzy.js';

export interface ParsedAmazonItem {
  asin: string | null;
  title: string;
  category: string;
  quantity: number;
  unit_price: number;
  item_total: number;
  product_url: string | null;
}

export interface ParsedAmazonOrder {
  order_id: string;
  retailer?: string;
  order_date: string;
  ship_date: string | null;
  total_amount: number;
  subtotal: number;
  tax: number;
  shipping: number;
  payment_last4: string | null;
  status: string;
  items: ParsedAmazonItem[];
}

export function inferAmazonItemCategory(title: string): string {
  const t = title.toLowerCase();
  if (/(headphone|earbud|usb|charger|cable|keyboard|mouse|monitor|ssd|ram|laptop|ipad|kindle|adapter|battery|power bank|hdmi|bluetooth|speaker|camera|webcam|router)/i.test(t)) {
    return 'Electronics';
  }
  if (/(coffee|tea|snack|protein|oat|organic|olive oil|pantry|cereal|chocolate|beans|pasta|sauce|spice|sparkling|grocery|k-cup|matcha)/i.test(t)) {
    return 'Groceries & Pantry';
  }
  if (/(paper towel|toilet paper|detergent|dish soap|trash bag|filter|vacuum|mop|sponge|laundry|cleaner|storage|hanger|light bulb|curtain|towel|sheet|pillow)/i.test(t)) {
    return 'Household Supplies';
  }
  if (/(vitamin|supplement|shampoo|conditioner|lotion|sunscreen|toothpaste|floss|razor|skincare|serum|deodorant|first aid|medicine|ibuprofen|band-aid)/i.test(t)) {
    return 'Health & Personal Care';
  }
  if (/(dog|cat|pet|kibble|litter|leash|treat|chew|aquarium)/i.test(t)) {
    return 'Pet Supplies';
  }
  if (/(book|paperback|hardcover|edition|kindle|notebook|journal|pen|marker|binder|desk|stand|ergonomic)/i.test(t)) {
    return 'Books & Office';
  }
  if (/(shirt|sock|shoe|jacket|hoodie|jeans|shorts|hat|belt|sneaker|legging|sweater)/i.test(t)) {
    return 'Clothing & Apparel';
  }
  if (/(dumbbell|yoga|kettlebell|resistance band|running|cycling|camping|tent|water bottle|gym|foam roller)/i.test(t)) {
    return 'Fitness & Outdoors';
  }
  if (/(lego|toy|board game|puzzle|doll|plush|craft|paint)/i.test(t)) {
    return 'Toys & Games';
  }
  return 'General Shopping';
}

function parseCsvLine(line: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

function parseMoney(val: string | number | undefined): number {
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  if (!val) return 0;
  const cleaned = String(val).replace(/[^0-9.-]/g, '');
  const n = parseFloat(cleaned);
  return Number.isFinite(n) ? n : 0;
}

function normalizeDate(raw: string | undefined): string {
  if (!raw) return new Date().toISOString().slice(0, 10);
  const s = raw.trim();
  // ISO format
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  // MM/DD/YYYY
  const mdy = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})/);
  if (mdy) {
    const year = mdy[3].length === 2 ? `20${mdy[3]}` : mdy[3];
    return `${year}-${mdy[1].padStart(2, '0')}-${mdy[2].padStart(2, '0')}`;
  }
  const d = new Date(s);
  if (!Number.isNaN(d.getTime())) return d.toISOString().slice(0, 10);
  return new Date().toISOString().slice(0, 10);
}

function extractLast4(raw: string | undefined): string | null {
  if (!raw) return null;
  const m = raw.match(/(\d{4})\b/);
  return m ? m[1] : null;
}

export function parseAmazonContent(content: string, defaultRetailer = 'Amazon'): ParsedAmazonOrder[] {
  const trimmed = content.trim();
  if (!trimmed) return [];

  // JSON format support
  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    const parsed = JSON.parse(trimmed);
    const arr = Array.isArray(parsed) ? parsed : parsed.orders || [parsed];
    return arr.map((o: Record<string, unknown>) => {
      const rawItems = (o.items as Array<Record<string, unknown>>) || [];
      const items: ParsedAmazonItem[] = rawItems.map((it) => {
        const title = String(it.title || it.product_name || it.name || 'Item');
        const qty = Math.max(1, Number(it.quantity || 1));
        const unitPrice = parseMoney(it.unit_price as string | number | undefined) || parseMoney(it.price as string | number | undefined);
        const itemTotal = parseMoney(it.item_total as string | number | undefined) || Number((unitPrice * qty).toFixed(2));
        const asin = it.asin ? String(it.asin) : null;
        return {
          asin,
          title,
          category: it.category ? String(it.category) : inferAmazonItemCategory(title),
          quantity: qty,
          unit_price: unitPrice || Number((itemTotal / qty).toFixed(2)),
          item_total: itemTotal,
          product_url: asin ? `https://www.amazon.com/dp/${asin}` : null,
        };
      });
      const subtotal =
        parseMoney(o.subtotal as string | number | undefined) ||
        items.reduce((s, x) => s + x.item_total, 0);
      const tax = parseMoney(o.tax as string | number | undefined);
      const shipping = parseMoney(o.shipping as string | number | undefined);
      const total =
        parseMoney(o.total_amount as string | number | undefined) ||
        parseMoney(o.total as string | number | undefined) ||
        Number((subtotal + tax + shipping).toFixed(2));

      return {
        order_id: String(o.order_id || o.orderId || `RCPT-${crypto.randomUUID().slice(0, 8)}`),
        retailer: String(o.retailer || o.store || defaultRetailer),
        order_date: normalizeDate(String(o.order_date || o.orderDate || o.date || '')),
        ship_date: o.ship_date || o.shipDate ? normalizeDate(String(o.ship_date || o.shipDate)) : null,
        total_amount: Number(total.toFixed(2)),
        subtotal: Number(subtotal.toFixed(2)),
        tax: Number(tax.toFixed(2)),
        shipping: Number(shipping.toFixed(2)),
        payment_last4: extractLast4(String(o.payment_last4 || o.payment || '')),
        status: String(o.status || 'Delivered'),
        items,
      };
    });
  }

  // CSV format support (Amazon Privacy Request Retail.OrderHistory.csv OR extension exports)
  const lines = trimmed.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];
  const headers = parseCsvLine(lines[0]).map((h) => h.toLowerCase().trim());

  const findCol = (patterns: RegExp[]) =>
    headers.findIndex((h) => patterns.some((p) => p.test(h)));

  const colOrderId = findCol([/^order\s*id$/i, /order.?id/i]);
  const colOrderDate = findCol([/^order\s*date$/i, /^date$/i]);
  const colShipDate = findCol([/ship\s*date/i]);
  const colTitle = findCol([/product\s*name/i, /^title$/i, /item\s*name/i, /description/i, /^items$/i]);
  const colAsin = findCol([/^asin/i]);
  const colQty = findCol([/^quantity$/i, /^qty$/i]);
  const colUnitPrice = findCol([/^unit\s*price$/i, /^purchase\s*price/i, /^price$/i]);
  const colItemTotal = findCol([/shipment\s*item\s*subtotal$/i, /item\s*total/i, /total\s*owed/i]);
  const colTax = findCol([/tax$/i, /subtotal\s*tax/i]);
  const colShipping = findCol([/shipping\s*charge/i, /^shipping$/i]);
  const colOrderTotal = findCol([/total\s*owed/i, /order\s*total/i, /^total$/i]);
  const colPayment = findCol([/payment\s*instrument/i, /payment/i, /card/i]);
  const colStatus = findCol([/order\s*status/i, /^status$/i]);
  const colCategory = findCol([/^category$/i]);
  const colRetailer = findCol([/^retailer$/i, /^store$/i, /^merchant$/i]);

  const orderMap = new Map<string, ParsedAmazonOrder>();

  for (let i = 1; i < lines.length; i++) {
    const row = parseCsvLine(lines[i]);
    if (row.length < 2) continue;

    const orderId =
      (colOrderId >= 0 ? row[colOrderId] : '') || `AMZ-CSV-${i}`;
    const orderDate = normalizeDate(colOrderDate >= 0 ? row[colOrderDate] : undefined);
    const shipDate = colShipDate >= 0 && row[colShipDate] ? normalizeDate(row[colShipDate]) : null;
    const title = (colTitle >= 0 ? row[colTitle] : '') || 'Amazon Item';
    const asin = colAsin >= 0 && row[colAsin] ? row[colAsin] : null;
    const qty = Math.max(1, parseInt(colQty >= 0 ? row[colQty] : '1', 10) || 1);
    const unitPrice = parseMoney(colUnitPrice >= 0 ? row[colUnitPrice] : undefined);
    const rowTotalOwed = parseMoney(colOrderTotal >= 0 ? row[colOrderTotal] : undefined);
    const tax = parseMoney(colTax >= 0 ? row[colTax] : undefined);
    const shipping = parseMoney(colShipping >= 0 ? row[colShipping] : undefined);
    const itemSubtotal =
      parseMoney(colItemTotal >= 0 ? row[colItemTotal] : undefined) ||
      (unitPrice > 0 ? unitPrice * qty : Math.max(0, rowTotalOwed - tax - shipping));
    const category =
      (colCategory >= 0 && row[colCategory]) || inferAmazonItemCategory(title);

    const existing = orderMap.get(orderId);
    const item: ParsedAmazonItem = {
      asin,
      title,
      category,
      quantity: qty,
      unit_price: Number((unitPrice || itemSubtotal / qty).toFixed(2)),
      item_total: Number(itemSubtotal.toFixed(2)),
      product_url: asin ? `https://www.amazon.com/dp/${asin}` : null,
    };

    if (!existing) {
      orderMap.set(orderId, {
        order_id: orderId,
        retailer: (colRetailer >= 0 && row[colRetailer]) || defaultRetailer,
        order_date: orderDate,
        ship_date: shipDate,
        total_amount: Number((rowTotalOwed || itemSubtotal + tax + shipping).toFixed(2)),
        subtotal: Number(itemSubtotal.toFixed(2)),
        tax: Number(tax.toFixed(2)),
        shipping: Number(shipping.toFixed(2)),
        payment_last4: extractLast4(colPayment >= 0 ? row[colPayment] : undefined),
        status: (colStatus >= 0 && row[colStatus]) || 'Delivered',
        items: [item],
      });
    } else {
      existing.items.push(item);
      existing.subtotal = Number((existing.subtotal + itemSubtotal).toFixed(2));
      existing.tax = Number((existing.tax + tax).toFixed(2));
      existing.shipping = Number((existing.shipping + shipping).toFixed(2));
      existing.total_amount = Number(
        (existing.subtotal + existing.tax + existing.shipping).toFixed(2)
      );
      if (!existing.ship_date && shipDate) existing.ship_date = shipDate;
    }
  }

  return Array.from(orderMap.values());
}

export function saveAmazonOrders(orders: ParsedAmazonOrder[], source = 'import'): {
  ordersUpserted: number;
  itemsUpserted: number;
} {
  const db = getDb();
  const now = new Date().toISOString();
  let ordersUpserted = 0;
  let itemsUpserted = 0;

  db.exec('BEGIN');
  try {
    const upsertOrder = db.prepare(`
      INSERT INTO amazon_orders (order_id, retailer, order_date, ship_date, total_amount, subtotal, tax, shipping, payment_last4, status, source, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(order_id) DO UPDATE SET
        retailer = excluded.retailer,
        order_date = excluded.order_date,
        ship_date = excluded.ship_date,
        total_amount = excluded.total_amount,
        subtotal = excluded.subtotal,
        tax = excluded.tax,
        shipping = excluded.shipping,
        payment_last4 = COALESCE(excluded.payment_last4, amazon_orders.payment_last4),
        status = excluded.status
    `);
    const delItems = db.prepare('DELETE FROM amazon_items WHERE order_id = ?');
    const insItem = db.prepare(`
      INSERT INTO amazon_items (id, order_id, asin, title, category, quantity, unit_price, item_total, product_url)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const o of orders) {
      upsertOrder.run(
        o.order_id,
        o.retailer || 'Amazon',
        o.order_date,
        o.ship_date,
        o.total_amount,
        o.subtotal,
        o.tax,
        o.shipping,
        o.payment_last4,
        o.status,
        source,
        now
      );
      ordersUpserted++;
      delItems.run(o.order_id);
      for (const it of o.items) {
        insItem.run(
          `amzi-${crypto.randomUUID().slice(0, 12)}`,
          o.order_id,
          it.asin,
          it.title,
          it.category,
          it.quantity,
          it.unit_price,
          it.item_total,
          it.product_url
        );
        itemsUpserted++;
      }
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  logAudit('AMAZON_IMPORT', `Imported ${ordersUpserted} Amazon orders (${itemsUpserted} items)`);
  return { ordersUpserted, itemsUpserted };
}

function daysBetween(dateA: string, dateB: string): number {
  const a = new Date(dateA).getTime();
  const b = new Date(dateB).getTime();
  return Math.abs(Math.round((a - b) / (86400 * 1000)));
}

export function reconcileAmazonTransactions(): {
  matchedCount: number;
  splitMatches: number;
  unmatchedAmazonTx: number;
} {
  const db = getDb();

  // Pull Amazon-like transactions that don't have a manual override match
  const txs = db
    .prepare(`
      SELECT t.id, t.date, t.amount, t.raw_name, t.store_name, t.is_amazon, a.mask as account_mask,
             m.id as existing_match_id, m.manual_override
      FROM transactions t
      JOIN accounts a ON a.id = t.account_id
      LEFT JOIN amazon_matches m ON m.transaction_id = t.id
      WHERE t.amount > 0
    `)
    .all() as Array<{
    id: string;
    date: string;
    amount: number;
    raw_name: string;
    store_name: string;
    is_amazon: number;
    account_mask: string | null;
    existing_match_id: string | null;
    manual_override: number | null;
  }>;

  const orders = db
    .prepare('SELECT * FROM amazon_orders ORDER BY order_date DESC')
    .all() as unknown as Array<{
    order_id: string;
    retailer: string;
    order_date: string;
    ship_date: string | null;
    total_amount: number;
    subtotal: number;
    tax: number;
    shipping: number;
    payment_last4: string | null;
  }>;

  const retailerSet = new Set(orders.map((o) => (o.retailer || 'Amazon').toLowerCase()));

  const amazonTxs = txs.filter(
    (t) =>
      t.is_amazon === 1 ||
      compositeFuzzyScore(t.store_name, 'Amazon').score >= 0.78 ||
      /\b(amzn|amazon|amz\*)\b/i.test(t.raw_name) ||
      Array.from(retailerSet).some(
        (ret) => ret !== 'amazon' && compositeFuzzyScore(t.store_name, ret).score >= 0.78
      )
  );

  const allItems = db.prepare('SELECT * FROM amazon_items').all() as Array<{
    id: string;
    order_id: string;
    item_total: number;
    title: string;
  }>;

  const itemsByOrder = new Map<string, typeof allItems>();
  for (const it of allItems) {
    const arr = itemsByOrder.get(it.order_id) || [];
    arr.push(it);
    itemsByOrder.set(it.order_id, arr);
  }

  // Track already-used full orders so we don't double-match exact full orders
  const usedFullOrders = new Set<string>();
  for (const t of amazonTxs) {
    if (t.manual_override === 1 && t.existing_match_id) {
      const m = db
        .prepare('SELECT order_id, match_type FROM amazon_matches WHERE id = ?')
        .get(t.existing_match_id) as { order_id: string; match_type: string } | undefined;
      if (m && m.match_type === 'exact_order') usedFullOrders.add(m.order_id);
    }
  }

  const upsertMatch = db.prepare(`
    INSERT INTO amazon_matches (id, transaction_id, order_id, confidence, match_type, matched_amount, manual_override, created_at)
    VALUES (?, ?, ?, ?, ?, ?, 0, ?)
    ON CONFLICT(transaction_id) DO UPDATE SET
      order_id = excluded.order_id,
      confidence = excluded.confidence,
      match_type = excluded.match_type,
      matched_amount = excluded.matched_amount,
      created_at = excluded.created_at
    WHERE amazon_matches.manual_override = 0
  `);

  const now = new Date().toISOString();
  let matchedCount = 0;
  let splitMatches = 0;
  let unmatchedAmazonTx = 0;

  for (const tx of amazonTxs) {
    if (tx.manual_override === 1) {
      matchedCount++;
      continue;
    }

    let best: {
      order_id: string;
      confidence: number;
      match_type: string;
      matched_amount: number;
    } | null = null;

    for (const order of orders) {
      const orderRetailer = (order.retailer || 'Amazon').toLowerCase();
      const txMatchesRetailer =
        orderRetailer === 'amazon'
          ? tx.is_amazon === 1 || compositeFuzzyScore(tx.store_name, 'Amazon').score >= 0.75
          : compositeFuzzyScore(tx.store_name, orderRetailer).score >= 0.75;
      if (!txMatchesRetailer) continue;

      const refDate = order.ship_date || order.order_date;
      const dateDiff = Math.min(
        daysBetween(tx.date, order.order_date),
        daysBetween(tx.date, refDate)
      );
      if (dateDiff > 8) continue;

      const cardBonus =
        tx.account_mask && order.payment_last4 && tx.account_mask === order.payment_last4
          ? 0.06
          : 0;
      const dateScore = Math.max(0, 1 - dateDiff / 10);

      // Strategy 1: Exact or near-exact full order amount match
      const diff = Math.abs(tx.amount - order.total_amount);
      if (!usedFullOrders.has(order.order_id) && diff <= Math.max(0.05, order.total_amount * 0.015)) {
        const amtScore = diff <= 0.02 ? 1 : 0.92;
        const conf = Math.min(0.99, 0.72 * amtScore + 0.22 * dateScore + cardBonus);
        if (!best || conf > best.confidence) {
          best = {
            order_id: order.order_id,
            confidence: Number(conf.toFixed(3)),
            match_type: diff <= 0.02 ? 'exact_order' : 'fuzzy_amount_date',
            matched_amount: order.total_amount,
          };
        }
        continue;
      }

      // Strategy 2: Split-shipment item match (charge equals an item or pair of items + estimated tax rate)
      const orderItems = itemsByOrder.get(order.order_id) || [];
      if (orderItems.length > 1) {
        const taxRate = order.subtotal > 0 ? order.tax / order.subtotal : 0;
        // Single item shipment check
        for (const it of orderItems) {
          const withTax = Number((it.item_total * (1 + taxRate)).toFixed(2));
          const splitDiff = Math.min(
            Math.abs(tx.amount - withTax),
            Math.abs(tx.amount - it.item_total)
          );
          if (splitDiff <= Math.max(0.15, tx.amount * 0.025)) {
            const conf = Math.min(0.94, 0.68 + 0.2 * dateScore + cardBonus);
            if (!best || conf > best.confidence) {
              best = {
                order_id: order.order_id,
                confidence: Number(conf.toFixed(3)),
                match_type: 'split_shipment',
                matched_amount: withTax,
              };
            }
          }
        }
        // Pair of items shipment check (bounded for speed)
        if (orderItems.length <= 10) {
          for (let a = 0; a < orderItems.length; a++) {
            for (let b = a + 1; b < orderItems.length; b++) {
              const pairSub = orderItems[a].item_total + orderItems[b].item_total;
              const pairWithTax = Number((pairSub * (1 + taxRate)).toFixed(2));
              const pairDiff = Math.min(
                Math.abs(tx.amount - pairWithTax),
                Math.abs(tx.amount - pairSub)
              );
              if (pairDiff <= Math.max(0.18, tx.amount * 0.025)) {
                const conf = Math.min(0.91, 0.65 + 0.2 * dateScore + cardBonus);
                if (!best || conf > best.confidence) {
                  best = {
                    order_id: order.order_id,
                    confidence: Number(conf.toFixed(3)),
                    match_type: 'split_shipment',
                    matched_amount: pairWithTax,
                  };
                }
              }
            }
          }
        }
      }
    }

    if (best && best.confidence >= 0.72) {
      upsertMatch.run(
        `amzm-${crypto.randomUUID().slice(0, 12)}`,
        tx.id,
        best.order_id,
        best.confidence,
        best.match_type,
        best.matched_amount,
        now
      );
      if (best.match_type === 'exact_order') usedFullOrders.add(best.order_id);
      if (best.match_type === 'split_shipment') splitMatches++;
      matchedCount++;
    } else {
      unmatchedAmazonTx++;
    }
  }

  return { matchedCount, splitMatches, unmatchedAmazonTx };
}
