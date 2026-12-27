// The product's demo data: what a preview shows so people can try every
// screen. This is the one place it goes; each task that adds a screen adds the
// rows it needs here (demo data is part of a task's acceptance).
//
// It runs inside the transaction of scripts/demo.mjs, on previews only, and
// again when a preview's data is reset, so it must be idempotent: insert with
// ON CONFLICT DO NOTHING (or check first) and never fail when there is
// nothing to add. A live site never runs it.
//
// The starter has no product data yet, so it inserts nothing.
//
// client:   a connected pg client inside a transaction.
// accounts: the demo accounts by role ({} without sign-in).
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

// Default preview credentials documented on the sign-in screen. Overridable by
// the preview's account configuration or DEMO_*_PASSWORD values; never used on
// a live site because this seed only runs for previews.
const DEFAULT_DEMO_PASSWORDS = {
  admin: 'vega-admin-2026',
  kitchen: 'vega-kitchen-2026',
};

function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const derived = scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

function verifyPassword(password, storedHash) {
  const parts = typeof storedHash === 'string' ? storedHash.split('$') : [];
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  try {
    const derived = scryptSync(password, salt, 64);
    const expected = Buffer.from(expectedHex, 'hex');
    if (derived.length !== expected.length) return false;
    return timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

function resolveStaffCredential(accounts, role, email) {
  const list = Array.isArray(accounts?.[role]) ? accounts[role] : [];
  const match = list.find(
    (a) => a && typeof a === 'object' && typeof a.email === 'string' && a.email.toLowerCase() === email,
  );
  const entry = match ?? (list.length === 1 ? list[0] : undefined);
  const password =
    typeof entry?.password === 'string' && entry.password.length > 0
      ? entry.password
      : undefined;
  const resolvedEmail =
    match && typeof match.email === 'string' && match.email.trim()
      ? match.email.trim().toLowerCase()
      : typeof entry?.email === 'string' && entry.email.trim()
        ? entry.email.trim().toLowerCase()
        : email;
  return { email: resolvedEmail, password };
}

export async function demoData(client, accounts) {
  const adminCred = resolveStaffCredential(accounts, 'admin', 'admin@vega.local');
  const kitchenCred = resolveStaffCredential(accounts, 'kitchen', 'kitchen@vega.local');

  // Demo credentials come from the accounts passed by the caller, environment
  // values, or the documented preview defaults so preview QA can sign in.
  const adminPassword =
    adminCred.password ?? process.env.DEMO_ADMIN_PASSWORD ?? DEFAULT_DEMO_PASSWORDS.admin;
  const kitchenPassword =
    kitchenCred.password ?? process.env.DEMO_KITCHEN_PASSWORD ?? DEFAULT_DEMO_PASSWORDS.kitchen;

  const staff = [
    {
      email: adminCred.email,
      name: 'Vega Manager',
      role: 'admin',
      password: adminPassword,
      passwordHash: hashPassword(adminPassword),
    },
    {
      email: kitchenCred.email,
      name: 'Vega Kitchen',
      role: 'kitchen',
      password: kitchenPassword,
      passwordHash: hashPassword(kitchenPassword),
    },
  ];

  for (const user of staff) {
    const existing = await client.query(
      `SELECT id, role, active, password_hash
       FROM staff_users
       WHERE LOWER(email) = LOWER($1)
       LIMIT 1`,
      [user.email],
    );

    if (existing.rows.length === 0) {
      await client.query(
        `INSERT INTO staff_users (email, name, role, password_hash, active)
         VALUES ($1, $2, $3, $4, TRUE)
         ON CONFLICT (email) DO NOTHING`,
        [user.email, user.name, user.role, user.passwordHash],
      );
      continue;
    }

    const row = existing.rows[0];
    const passwordMatches = verifyPassword(user.password, row.password_hash);
    if (!passwordMatches || row.role !== user.role || !row.active) {
      await client.query(
        `UPDATE staff_users
         SET password_hash = $2,
             role = $3,
             active = TRUE,
             updated_at = NOW()
         WHERE id = $1`,
        [row.id, user.passwordHash, user.role],
      );
    }
  }

  const tables = [
    { code: 'T01', labelEn: 'Table 1 · Window', labelTr: 'Masa 1 · Pencere Kenarı', seats: 2, zone: 'main_hall' },
    { code: 'T02', labelEn: 'Table 2 · Patio', labelTr: 'Masa 2 · Teras', seats: 4, zone: 'garden' },
    { code: 'T03', labelEn: 'Table 3 · Chef Counter', labelTr: 'Masa 3 · Şef Tezgahı', seats: 2, zone: 'main_hall' },
    { code: 'T04', labelEn: 'Table 4 · Courtyard', labelTr: 'Masa 4 · Avlu', seats: 4, zone: 'garden' },
    { code: 'T05', labelEn: 'Table 5 · Booth', labelTr: 'Masa 5 · Loca', seats: 6, zone: 'main_hall' },
    { code: 'T06', labelEn: 'Table 6 · Garden', labelTr: 'Masa 6 · Bahçe', seats: 4, zone: 'garden' },
  ];

  for (const table of tables) {
    await client.query(
      `INSERT INTO restaurant_tables (code, label_en, label_tr, seats, zone, active)
       VALUES ($1, $2, $3, $4, $5, TRUE)
       ON CONFLICT (code) DO NOTHING`,
      [table.code, table.labelEn, table.labelTr, table.seats, table.zone],
    );
    // Tables an earlier seed added before zones existed. A table staff have
    // edited since has a newer updated_at and is left alone.
    await client.query(
      `UPDATE restaurant_tables SET zone = $2
       WHERE code = $1 AND zone <> $2 AND updated_at = created_at`,
      [table.code, table.zone],
    );
  }

  const categories = [
    { slug: 'starters', nameEn: 'Starters', nameTr: 'Başlangıçlar', sortOrder: 1 },
    { slug: 'smash-grill', nameEn: 'Smash & Grill', nameTr: 'Smash & Izgara', sortOrder: 2 },
    { slug: 'wood-fired-sides', nameEn: 'Wood-Fired Sides', nameTr: 'Odun Ateşi Yan Lezzetler', sortOrder: 3 },
    { slug: 'desserts-drinks', nameEn: 'Desserts & Drinks', nameTr: 'Tatlılar & İçecekler', sortOrder: 4 },
  ];

  for (const cat of categories) {
    await client.query(
      `INSERT INTO menu_categories (slug, name_en, name_tr, sort_order, active)
       VALUES ($1, $2, $3, $4, TRUE)
       ON CONFLICT (slug) DO NOTHING`,
      [cat.slug, cat.nameEn, cat.nameTr, cat.sortOrder],
    );
  }

  const catRes = await client.query('SELECT id, slug FROM menu_categories');
  const catIdBySlug = new Map(catRes.rows.map((r) => [r.slug, r.id]));

  const dishes = [
    {
      categorySlug: 'starters',
      slug: 'charred-burrata-tomato',
      nameEn: 'Charred Heirloom Tomato & Burrata',
      nameTr: 'Közlenmiş Atalık Domates & Burrata',
      descriptionEn: 'Creamy Pugliese burrata over wood-charred heirloom tomatoes, basil oil, and flaky sea salt.',
      descriptionTr: 'Odun ateşinde közlenmiş atalık domatesler üzerinde kremalı burrata, fesleğen yağı ve deniz tuzu.',
      priceKurus: 34000,
      photoUrl: '/images/design/99082eb3-illustrative-charred-eggplant-dip.jpg',
      dietaryTags: ['vegetarian', 'gluten_free'],
      allergens: ['dairy'],
      sortOrder: 1,
      modifiers: [
        { nameEn: 'Add Grilled Sourdough', nameTr: 'Izgara Ekşi Maya Ekmek Ekle', priceKurus: 4500, isDefault: false },
        { nameEn: 'Extra Pesto Drizzle', nameTr: 'Ekstra Fesleğen Sos', priceKurus: 3000, isDefault: false },
      ],
    },
    {
      categorySlug: 'starters',
      slug: 'crispy-cauliflower-harissa',
      nameEn: 'Crispy Cauliflower & Smoked Harissa',
      nameTr: 'Çıtır Karnabahar & İsli Harissa',
      descriptionEn: 'Golden roasted florets glazed in smoky harissa, tahini yogurt, and toasted sesame.',
      descriptionTr: 'İsli harissa soslu çıtır karnabahar, tahinli yoğurt ve kavrulmuş susam.',
      priceKurus: 26000,
      photoUrl: '/images/design/3920c948-illustrative-crispy-chili-halloumi.jpg',
      dietaryTags: ['vegetarian', 'spicy', 'gluten_free'],
      allergens: ['dairy', 'sesame'],
      sortOrder: 2,
      modifiers: [
        { nameEn: 'Extra Tahini Dip', nameTr: 'Ekstra Tahin Sos', priceKurus: 2500, isDefault: false },
        { nameEn: 'Mild Spice Level', nameTr: 'Az Acılı', priceKurus: 0, isDefault: false },
      ],
    },
    {
      categorySlug: 'starters',
      slug: 'aegean-mezze-trio',
      nameEn: 'Aegean Mezze Trio & Flatbread',
      nameTr: 'Ege Meze Üçlüsü & Lavaş',
      descriptionEn: 'Whipped fava, roasted red pepper muhammara with walnuts, and herb-marinated olives.',
      descriptionTr: 'Fava, cevizli köz biber muhammara ve kekik marine zeytinler, sıcak lavaş eşliğinde.',
      priceKurus: 29000,
      photoUrl: '/images/design/99082eb3-illustrative-charred-eggplant-dip.jpg',
      dietaryTags: ['vegan'],
      allergens: ['gluten', 'nuts', 'sesame'],
      sortOrder: 3,
      modifiers: [
        { nameEn: 'Extra Warm Flatbread', nameTr: 'Ekstra Sıcak Lavaş', priceKurus: 3500, isDefault: false },
      ],
    },
    {
      categorySlug: 'smash-grill',
      slug: 'vega-double-smash',
      nameEn: 'Vega Double Smash Burger',
      nameTr: 'Vega Double Smash Burger',
      descriptionEn: 'Two dry-aged beef patties smashed crisp, aged cheddar, caramelized onions, and house zesty sauce on brioche.',
      descriptionTr: 'Çift kat çıtır mühürlenmiş dana köfte, eski kaşar, karamelize soğan ve özel soslu brioche ekmek.',
      priceKurus: 44000,
      photoUrl: '/images/design/72ef9499-illustrative-hero-smash-burger.jpg',
      dietaryTags: [],
      allergens: ['gluten', 'dairy', 'eggs'],
      sortOrder: 1,
      modifiers: [
        { nameEn: 'Extra Beef Patty', nameTr: 'Ekstra Dana Köfte', priceKurus: 11000, isDefault: false },
        { nameEn: 'Smoked Beef Bacon', nameTr: 'Füme Dana Pastırma', priceKurus: 7500, isDefault: false },
        { nameEn: 'Truffle Aioli', nameTr: 'Trüflü Aioli', priceKurus: 4000, isDefault: false },
      ],
    },
    {
      categorySlug: 'smash-grill',
      slug: 'hot-honey-chicken-grill',
      nameEn: 'Hot Honey Chargrilled Chicken',
      nameTr: 'Acı Ballı Izgara Tavuk',
      descriptionEn: 'Free-range chicken thigh glazed with Calabrian chili honey, pickled slaw, and herb butter.',
      descriptionTr: 'Acı biberli bal ile sırlanmış ızgara tavuk but, turşulu lahana salatası ve otlu tereyağı.',
      priceKurus: 38000,
      photoUrl: '/images/design/1e8ea004-illustrative-braised-lamb-shank.jpg',
      dietaryTags: ['spicy', 'gluten_free'],
      allergens: ['dairy'],
      sortOrder: 2,
      modifiers: [
        { nameEn: 'Extra Hot Honey Glaze', nameTr: 'Ekstra Acı Bal Sos', priceKurus: 3000, isDefault: false },
      ],
    },
    {
      categorySlug: 'smash-grill',
      slug: 'wood-fired-ribeye-skewer',
      nameEn: 'Wood-Fired Ribeye Skewers',
      nameTr: 'Odun Ateşinde Antrikot Şiş',
      descriptionEn: 'Marinated prime ribeye cubes over oak embers with charred padron peppers and sumac onions.',
      descriptionTr: 'Meşe közünde marine edilmiş antrikot küpleri, köz biber ve sumaklı soğan.',
      priceKurus: 59000,
      photoUrl: '/images/design/1e8ea004-illustrative-braised-lamb-shank.jpg',
      dietaryTags: ['gluten_free'],
      allergens: [],
      sortOrder: 3,
      modifiers: [
        { nameEn: 'Medium Rare', nameTr: 'Az Orta Pişmiş', priceKurus: 0, isDefault: true },
        { nameEn: 'Chimichurri Sauce', nameTr: 'Chimichurri Sos', priceKurus: 3500, isDefault: false },
      ],
    },
    {
      categorySlug: 'wood-fired-sides',
      slug: 'truffle-parmesan-fries',
      nameEn: 'Truffle & Aged Parmesan Fries',
      nameTr: 'Trüflü & Parmesanlı Patates',
      descriptionEn: 'Hand-cut twice-fried potatoes tossed in white truffle oil, grated parmesan, and rosemary.',
      descriptionTr: 'El kesimi çıtır patates, beyaz trüf yağı, rendelenmiş parmesan ve taze biberiye.',
      priceKurus: 19500,
      photoUrl: '/images/design/3920c948-illustrative-crispy-chili-halloumi.jpg',
      dietaryTags: ['vegetarian', 'gluten_free'],
      allergens: ['dairy'],
      sortOrder: 1,
      modifiers: [
        { nameEn: 'Garlic Herb Mayo', nameTr: 'Sarımsaklı Otlu Mayonez', priceKurus: 2500, isDefault: false },
      ],
    },
    {
      categorySlug: 'wood-fired-sides',
      slug: 'blistered-broccolini-lemon',
      nameEn: 'Blistered Broccolini & Charred Lemon',
      nameTr: 'Közlenmiş Brokolini & Limon',
      descriptionEn: 'High-heat charred broccolini with toasted almond flakes, chili oil, and grilled lemon.',
      descriptionTr: 'Yüksek ateşte közlenmiş brokolini, file badem, acı yağ ve ızgara limon.',
      priceKurus: 21000,
      photoUrl: '/images/design/3920c948-illustrative-crispy-chili-halloumi.jpg',
      dietaryTags: ['vegan', 'gluten_free', 'spicy'],
      allergens: ['nuts'],
      sortOrder: 2,
      modifiers: [
        { nameEn: 'Skip Chili Flakes', nameTr: 'Acısız Hazırla', priceKurus: 0, isDefault: false },
      ],
    },
    {
      categorySlug: 'wood-fired-sides',
      slug: 'smoked-corn-elote',
      nameEn: 'Wood-Fired Sweet Corn Ribs',
      nameTr: 'Odun Ateşinde Mısır Kaburga',
      descriptionEn: 'Charred sweet corn ribs brushed with smoked paprika butter, feta crumble, and lime.',
      descriptionTr: 'İsli kırmızı biberli tereyağı, ezine peyniri ve misket limonu ile közlenmiş mısır.',
      priceKurus: 18500,
      photoUrl: '/images/design/3920c948-illustrative-crispy-chili-halloumi.jpg',
      dietaryTags: ['vegetarian', 'gluten_free'],
      allergens: ['dairy'],
      sortOrder: 3,
      modifiers: [
        { nameEn: 'Vegan Herb Oil (No Dairy)', nameTr: 'Vegan Otlu Yağ (Sütsüz)', priceKurus: 0, isDefault: false },
      ],
    },
    {
      categorySlug: 'desserts-drinks',
      slug: 'burnt-basque-cheesecake',
      nameEn: 'San Sebastián Burnt Cheesecake',
      nameTr: 'San Sebastián Yanık Cheesecake',
      descriptionEn: 'Caramelized crust with a velvety molten center, served with dark chocolate ganache.',
      descriptionTr: 'Karamelize dış yüzey ve akışkan iç doku, bitter çikolata ganaj ile.',
      priceKurus: 27000,
      photoUrl: '/images/design/11c3894b-illustrative-burnt-honey-fig-tart.jpg',
      dietaryTags: ['vegetarian'],
      allergens: ['dairy', 'eggs', 'gluten'],
      sortOrder: 1,
      modifiers: [
        { nameEn: 'Extra Chocolate Ganache', nameTr: 'Ekstra Çikolata Ganaj', priceKurus: 4000, isDefault: false },
        { nameEn: 'Crushed Pistachio Topping', nameTr: 'Antep Fıstığı Parçaları', priceKurus: 4500, isDefault: false },
      ],
    },
    {
      categorySlug: 'desserts-drinks',
      slug: 'blood-orange-spritz',
      nameEn: 'Blood Orange & Rosemary Spritz',
      nameTr: 'Kan Portakalı & Biberiye Spritz',
      descriptionEn: 'Cold-pressed blood orange, sparkling mineral water, rosemary sprig, and citrus zest (zero-proof).',
      descriptionTr: 'Taze sıkılmış kan portakalı, maden suyu, taze biberiye ve narenciye kabuğu (alkolsüz).',
      priceKurus: 14500,
      photoUrl: '/images/design/42362819-illustrative-sumac-mint-lemonade.jpg',
      dietaryTags: ['vegan', 'gluten_free'],
      allergens: [],
      sortOrder: 2,
      modifiers: [
        { nameEn: 'Less Ice', nameTr: 'Az Buzlu', priceKurus: 0, isDefault: false },
      ],
    },
    {
      categorySlug: 'desserts-drinks',
      slug: 'iced-pistachio-latte',
      nameEn: 'Iced Antep Pistachio Latte',
      nameTr: 'Buzlu Antep Fıstıklı Latte',
      descriptionEn: 'Double-shot specialty espresso over silky milk and house-roasted Antep pistachio cream.',
      descriptionTr: 'Çift shot nitelikli espresso, soğuk süt ve ev yapımı kavrulmuş Antep fıstığı kreması.',
      priceKurus: 16500,
      photoUrl: '/images/design/0f2637fd-illustrative-espresso-tonic.jpg',
      dietaryTags: ['vegetarian', 'gluten_free'],
      allergens: ['dairy', 'nuts'],
      sortOrder: 3,
      modifiers: [
        { nameEn: 'Oat Milk', nameTr: 'Yulaf Sütü', priceKurus: 2500, isDefault: false },
        { nameEn: 'Extra Espresso Shot', nameTr: 'Ekstra Espresso Shot', priceKurus: 3500, isDefault: false },
      ],
    },
  ];

  for (const dish of dishes) {
    const categoryId = catIdBySlug.get(dish.categorySlug);
    if (!categoryId) continue;

    const existing = await client.query(
      `SELECT id, photo_url FROM menu_items WHERE slug = $1 LIMIT 1`,
      [dish.slug],
    );

    if (existing.rows.length === 0) {
      const inserted = await client.query(
        `INSERT INTO menu_items (
          category_id, slug, name_en, name_tr, description_en, description_tr,
          price_kurus, photo_url, dietary_tags, allergens, available, sort_order
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, TRUE, $11)
        RETURNING id`,
        [
          categoryId,
          dish.slug,
          dish.nameEn,
          dish.nameTr,
          dish.descriptionEn,
          dish.descriptionTr,
          dish.priceKurus,
          dish.photoUrl,
          dish.dietaryTags,
          dish.allergens,
          dish.sortOrder,
        ],
      );

      const itemId = inserted.rows[0]?.id;
      if (itemId && dish.modifiers.length > 0) {
        for (const mod of dish.modifiers) {
          await client.query(
            `INSERT INTO menu_modifiers (item_id, name_en, name_tr, price_kurus, is_default)
             VALUES ($1, $2, $3, $4, $5)`,
            [itemId, mod.nameEn, mod.nameTr, mod.priceKurus, mod.isDefault],
          );
        }
      }
      continue;
    }

    // Earlier seeds stored no photo, or a path that was never shipped. Repair
    // those rows and leave a photo chosen in the dashboard alone.
    const currentPhotoUrl = existing.rows[0].photo_url;
    if (currentPhotoUrl === '' || currentPhotoUrl === `/images/dishes/${dish.slug}.jpg`) {
      await client.query(
        `UPDATE menu_items SET photo_url = $2, updated_at = NOW() WHERE id = $1`,
        [existing.rows[0].id, dish.photoUrl],
      );
    }
  }

  // An earlier seed called the cauliflower with yogurt vegan and listed no
  // dairy. Correct it only while all of its old seeded texts and tags remain.
  const cauliflower = dishes.find((dish) => dish.slug === 'crispy-cauliflower-harissa');
  if (cauliflower) {
    await client.query(
      `UPDATE menu_items
       SET dietary_tags = $2::text[], allergens = $3::text[], updated_at = NOW()
       WHERE slug = $1
         AND dietary_tags = $4::text[]
         AND allergens = $5::text[]
         AND description_en = $6
         AND description_tr = $7`,
      [
        cauliflower.slug,
        cauliflower.dietaryTags,
        cauliflower.allergens,
        ['vegan', 'spicy', 'gluten_free'],
        ['sesame'],
        cauliflower.descriptionEn,
        cauliflower.descriptionTr,
      ],
    );
  }

  // Seed sample orders and waiter call idempotently for KDS and Admin Overview
  const tableRes = await client.query(`SELECT id, code, label_en, label_tr FROM restaurant_tables WHERE code IN ('T01', 'T02', 'T04')`);
  const tableMap = new Map(tableRes.rows.map((r) => [r.code, r]));

  const itemRes = await client.query(
    `SELECT id, slug, name_en, name_tr, price_kurus FROM menu_items WHERE slug IN ('vega-double-smash', 'truffle-parmesan-fries', 'blood-orange-spritz', 'charred-burrata-tomato', 'burnt-basque-cheesecake')`,
  );
  const itemMap = new Map(itemRes.rows.map((r) => [r.slug, r]));

  const sampleOrders = [
    {
      orderNumber: 'VG-1001',
      tableCode: 'T02',
      status: 'preparing',
      notes: 'No pickles on one burger, please.',
      lines: [
        { slug: 'vega-double-smash', qty: 2 },
        { slug: 'truffle-parmesan-fries', qty: 1 },
      ],
    },
    {
      orderNumber: 'VG-1002',
      tableCode: 'T04',
      status: 'pending',
      notes: 'Serve drinks first.',
      lines: [
        { slug: 'charred-burrata-tomato', qty: 1 },
        { slug: 'blood-orange-spritz', qty: 2 },
      ],
    },
    {
      orderNumber: 'VG-1003',
      tableCode: 'T01',
      status: 'served',
      notes: '',
      lines: [
        { slug: 'burnt-basque-cheesecake', qty: 1 },
      ],
    },
  ];

  for (const sample of sampleOrders) {
    const table = tableMap.get(sample.tableCode);
    if (!table) continue;

    const resolvedLines = [];
    let totalKurus = 0;
    for (const line of sample.lines) {
      const item = itemMap.get(line.slug);
      if (!item) continue;
      const lineTotal = item.price_kurus * line.qty;
      totalKurus += lineTotal;
      resolvedLines.push({ item, qty: line.qty, lineTotal });
    }
    if (resolvedLines.length === 0 || totalKurus <= 0) continue;

    // A random per-run idempotency key: the seeded orders are matched by their
    // fixed order_number below so re-running stays idempotent, while the key
    // itself can never be guessed to read an existing order.
    const idempotencyKey = `demo-${randomBytes(24).toString('base64url')}`;

    const orderInsert = await client.query(
      `INSERT INTO orders (
        order_number, table_id, table_code, table_label_en, table_label_tr,
        status, total_kurus, notes, idempotency_key
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
      ON CONFLICT (order_number) DO NOTHING
      RETURNING id`,
      [
        sample.orderNumber,
        table.id,
        table.code,
        table.label_en,
        table.label_tr,
        sample.status,
        totalKurus,
        sample.notes,
        idempotencyKey,
      ],
    );

    if (orderInsert.rows.length > 0) {
      const orderId = orderInsert.rows[0].id;
      for (const line of resolvedLines) {
        await client.query(
          `INSERT INTO order_items (
            order_id, menu_item_id, name_en, name_tr, unit_price_kurus, quantity, modifiers, line_total_kurus
          ) VALUES ($1, $2, $3, $4, $5, $6, '[]'::jsonb, $7)`,
          [
            orderId,
            line.item.id,
            line.item.name_en,
            line.item.name_tr,
            line.item.price_kurus,
            line.qty,
            line.lineTotal,
          ],
        );
      }
    }
  }

  const existingCalls = await client.query(`SELECT id FROM waiter_calls LIMIT 1`);
  if (existingCalls.rows.length === 0) {
    const t02 = tableMap.get('T02');
    if (t02) {
      await client.query(
        `INSERT INTO waiter_calls (table_id, table_code, table_label_en, table_label_tr, kind, status, note)
         VALUES ($1, $2, $3, $4, 'waiter', 'open', 'Extra napkins please')`,
        [t02.id, t02.code, t02.label_en, t02.label_tr],
      );
    }
  }
}

