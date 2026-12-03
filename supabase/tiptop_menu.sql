-- ============================================================================
-- SMARTMENU QR — Préparation isolée du restaurant TIPTOP Restaurant & Lounge
--                (Lubumbashi) — Identité Champagne & Vert Profond
--
-- Transaction atomique, idempotente & strictement isolée :
--   - Cible EXCLUSIVEMENT 'tiptop-lubumbashi-mx7xcm2a'
--   - ON CONFLICT verrouillés par WHERE ... restaurant_id = 'tiptop-lubumbashi-mx7xcm2a'
--   - Préserve owner_id, address_fr, address_en, phone, slug et city existants
--   - N'ALTÈRE ABSOLUMENT RIEN dans 'rocomamas-lubumbashi' ni 'urban-table-lubumbashi-mx6ig4yy'
--   - Tarifs clairement identifiés comme tarifs de démonstration (FC)
--
-- Exécution : Supabase Dashboard → SQL Editor → Coller et exécuter.
-- ============================================================================

begin;

-- ============================================================================
-- 0. CAPTURE D'ÉTAT PRE-EXÉCUTION DES RESTAURANTS EXISTANTS & GARDE-FOUS
-- ============================================================================
create temp table _existing_venues_guard on commit drop as
select
  r.id,
  r.name,
  r.owner_id,
  r.updated_at as rest_updated_at,
  r.hero_image as rest_hero_image,
  r.primary_color,
  r.secondary_color,
  (select count(*) from public.menu_items m where m.restaurant_id = r.id) as items_count,
  (select count(*) from public.categories c where c.restaurant_id = r.id) as own_cats_count
from public.restaurants r
where r.id in ('rocomamas-lubumbashi', 'urban-table-lubumbashi-mx6ig4yy');

create temp table _global_cats_guard on commit drop as
select count(*) as global_cats_count
from public.categories
where restaurant_id is null;

create temp table _profiles_guard on commit drop as
select
  count(*) as total_profiles,
  count(*) filter (where role = 'super_admin' and is_active = true) as active_super_admins,
  md5(coalesce(string_agg(id::text || ':' || role || ':' || coalesce(restaurant_id, '') || ':' || is_active::text, '|' order by id), '')) as profiles_digest
from public.profiles;

do $$
declare
  v_conflict_cat text;
  v_conflict_item text;
begin
  select c.id into v_conflict_cat
  from public.categories c
  where c.id in (
    'tt-popular-picks',
    'tt-starters',
    'tt-signature-grill',
    'tt-main-courses',
    'tt-burgers-sandwiches',
    'tt-sides',
    'tt-desserts',
    'tt-soft-drinks-juices',
    'tt-mocktails-cocktails'
  )
    and c.restaurant_id is distinct from 'tiptop-lubumbashi-mx7xcm2a'
  limit 1;

  if v_conflict_cat is not null then
    raise exception 'Conflit d''identifiant catégorie (%) appartenant à un autre établissement. Rollback effectué.', v_conflict_cat;
  end if;

  select m.id into v_conflict_item
  from public.menu_items m
  where m.id in (
    'tt-01','tt-02','tt-03','tt-04','tt-05','tt-06','tt-07','tt-08','tt-09','tt-10',
    'tt-11','tt-12','tt-13','tt-14','tt-15','tt-16','tt-17','tt-18','tt-19','tt-20',
    'tt-21','tt-22','tt-23','tt-24','tt-25','tt-26','tt-27','tt-28','tt-29','tt-30',
    'tt-31','tt-32','tt-33','tt-34','tt-35','tt-36','tt-37','tt-38','tt-39','tt-40',
    'tt-41','tt-42','tt-43'
  )
    and m.restaurant_id is distinct from 'tiptop-lubumbashi-mx7xcm2a'
  limit 1;

  if v_conflict_item is not null then
    raise exception 'Conflit d''identifiant produit (%) appartenant à un autre établissement. Rollback effectué.', v_conflict_item;
  end if;
end $$;

-- ============================================================================
-- 1. IDENTITÉ VISUELLE & COUVERTURE DE TIPTOP RESTAURANT & LOUNGE UNIQUEMENT
--    (Crée la fiche si absente, ou met à jour l'identité sans toucher à owner_id)
-- ============================================================================
insert into public.restaurants (
  id,
  slug,
  name,
  city,
  country_fr,
  country_en,
  address_fr,
  address_en,
  hours_fr,
  hours_en,
  phone,
  tagline_fr,
  tagline_en,
  description_fr,
  description_en,
  demo_disclaimer_fr,
  demo_disclaimer_en,
  hero_image,
  primary_color,
  secondary_color,
  is_active,
  is_demo
)
values (
  'tiptop-lubumbashi-mx7xcm2a',
  'tiptop-lubumbashi-mx7xcm2a',
  'TIPTOP Restaurant & Lounge',
  'Lubumbashi',
  'RDC',
  'DRC',
  'Route du Golf, Lubumbashi, République démocratique du Congo.',
  'Golf Road, Lubumbashi, Democratic Republic of the Congo.',
  'Lun – Dim : 11h00 – 23h30',
  'Mon – Sun: 11:00 AM – 11:30 PM',
  '+243 81 000 0000',
  'Good Food. Great Moments. · Grillades d''exception, cuisine internationale et lounge chic à Lubumbashi.',
  'Good Food. Great Moments. · Signature flame grill, international dining & modern lounge in Lubumbashi.',
  'Bienvenue chez TIPTOP Restaurant & Lounge à Lubumbashi. Savourez nos grillades premium au feu de bois, burgers gourmets, plats internationaux, desserts raffinés et mocktails signatures dans une ambiance lounge chic champagne et vert profond.',
  'Welcome to TIPTOP Restaurant & Lounge in Lubumbashi. Enjoy signature flame-grilled platters, craft burgers, international mains, artisanal desserts, and fresh mocktails in a refined champagne & deep forest green lounge setting.',
  'Menu de démonstration · Tarifs fictifs de démonstration en Francs Congolais (FC)',
  'Demo Menu · Illustrative demo prices in Congolese Francs (FC)',
  '/src/assets/images/hero_tiptop_grill_platter_1796325998762.jpg',
  '#263D35',
  '#71877D',
  true,
  true
)
on conflict (id) do update
  set name = excluded.name,
      tagline_fr = excluded.tagline_fr,
      tagline_en = excluded.tagline_en,
      description_fr = excluded.description_fr,
      description_en = excluded.description_en,
      demo_disclaimer_fr = excluded.demo_disclaimer_fr,
      demo_disclaimer_en = excluded.demo_disclaimer_en,
      hero_image = excluded.hero_image,
      primary_color = '#263D35',
      secondary_color = '#71877D',
      is_active = true,
      is_demo = true,
      updated_at = now()
  where public.restaurants.id = 'tiptop-lubumbashi-mx7xcm2a';

-- ============================================================================
-- 2. LES 9 CATÉGORIES EXCLUSIVES DE TIPTOP RESTAURANT & LOUNGE
--    (ON CONFLICT verrouillé sur restaurant_id = 'tiptop-lubumbashi-mx7xcm2a')
-- ============================================================================
insert into public.categories (
  id,
  restaurant_id,
  name_fr,
  name_en,
  description_fr,
  description_en,
  sort_order
)
values
  (
    'tt-popular-picks',
    'tiptop-lubumbashi-mx7xcm2a',
    'Popular Picks',
    'Popular Picks',
    'Les incontournables plébiscités par nos hôtes chez TIPTOP Restaurant & Lounge.',
    'Guest favorites and signature crowd-pleasers at TIPTOP Restaurant & Lounge.',
    1
  ),
  (
    'tt-starters',
    'tiptop-lubumbashi-mx7xcm2a',
    'Starters',
    'Starters',
    'Entrées chaudes, ailes croustillantes, calamars dorés et nachos à partager.',
    'Crispy starters, glazed chicken wings, golden calamari, and loaded nachos to share.',
    2
  ),
  (
    'tt-signature-grill',
    'tiptop-lubumbashi-mx7xcm2a',
    'Signature Grill',
    'Signature Grill',
    'Côtes de bœuf, côtelettes d''agneau, saumon saisi et grand plateau mixte au grill.',
    'Prime ribeye steak, herb lamb chops, charred salmon, and our signature mixed grill platter.',
    3
  ),
  (
    'tt-main-courses',
    'tiptop-lubumbashi-mx7xcm2a',
    'Main Courses',
    'Main Courses',
    'Pâtes crémeuses, bœuf sauté au wok, poisson grillé et suprême de volaille.',
    'Creamy pasta, savory wok-seared beef stir fry, grilled fish, and chicken supreme.',
    4
  ),
  (
    'tt-burgers-sandwiches',
    'tiptop-lubumbashi-mx7xcm2a',
    'Burgers & Sandwiches',
    'Burgers & Sandwiches',
    'Burgers gourmets double cheddar, poulet croustillant et club sandwich du lounge.',
    'Craft double-cheese burgers, crispy chicken fillets, and our triple-decker club sandwich.',
    5
  ),
  (
    'tt-sides',
    'tiptop-lubumbashi-mx7xcm2a',
    'Sides',
    'Sides',
    'Frites dorées, purée onctueuse, légumes grillés, riz vapeur et salade fraîche.',
    'Crisp golden fries, velvety mashed potatoes, charred vegetables, steamed rice, and side salad.',
    6
  ),
  (
    'tt-desserts',
    'tiptop-lubumbashi-mx7xcm2a',
    'Desserts',
    'Desserts',
    'Gâteau au chocolat, cheesecake vanille, brownie fondant, glace et fruits frais.',
    'Rich chocolate cake, creamy cheesecake, warm brownie, vanilla ice cream, and fruit salad.',
    7
  ),
  (
    'tt-soft-drinks-juices',
    'tiptop-lubumbashi-mx7xcm2a',
    'Soft Drinks & Juices',
    'Soft Drinks & Juices',
    'Sodas glacés, jus pressés minute à l''orange ou à l''ananas et eaux minérales.',
    'Chilled sodas, freshly squeezed orange and pineapple juices, still and sparkling water.',
    8
  ),
  (
    'tt-mocktails-cocktails',
    'tiptop-lubumbashi-mx7xcm2a',
    'Mocktails & Cocktails',
    'Mocktails & Cocktails',
    'Créations signatures rafraîchissantes du bar lounge TIPTOP.',
    'Signature refreshing mocktails and lounge bar creations crafted to order.',
    9
  )
on conflict (id) do update
  set name_fr = excluded.name_fr,
      name_en = excluded.name_en,
      description_fr = excluded.description_fr,
      description_en = excluded.description_en,
      sort_order = excluded.sort_order
  where public.categories.restaurant_id = 'tiptop-lubumbashi-mx7xcm2a';

-- ============================================================================
-- 3. LES 43 PRODUITS DE DÉMONSTRATION DE TIPTOP RESTAURANT & LOUNGE
--    (Tarifs fictifs de démonstration en FC ; ON CONFLICT verrouillé sur TIPTOP)
-- ============================================================================
insert into public.menu_items (
  id,
  restaurant_id,
  category_id,
  name_fr,
  name_en,
  description_fr,
  description_en,
  ingredients_fr,
  ingredients_en,
  price_fc,
  image_url,
  is_available,
  is_popular,
  is_specialty,
  spice_level,
  prep_minutes
)
values
  -- 1. POPULAR PICKS (5 produits)
  (
    'tt-01',
    'tiptop-lubumbashi-mx7xcm2a',
    'tt-popular-picks',
    'Peri-Peri Chicken',
    'Peri-Peri Chicken',
    'Demi-poulet grillé à la flamme, mariné aux épices peri-peri et herbes fraîches (tarif de démonstration).',
    'Flame-grilled chicken marinated in aromatic peri-peri spices and fresh herbs (demo price).',
    'Poulet fermier, sauce peri-peri maison, ail, citron vert, herbes grillées.',
    'Farm chicken, house peri-peri glaze, garlic, fresh lime, roasted herbs.',
    34000,
    '/src/assets/images/kin3_pilipili_wings_1794944702658.jpg',
    true,
    true,
    false,
    2,
    20
  ),
  (
    'tt-02',
    'tiptop-lubumbashi-mx7xcm2a',
    'tt-popular-picks',
    'Signature Steak',
    'Signature Steak',
    'Pièce de bœuf saisie à votre convenance, beurre maître d''hôtel et jus corsé (tarif de démonstration).',
    'Seared signature beef steak finished with herb butter and rich jus (demo price).',
    'Faux-filet de bœuf tendre, beurre aux herbes, poivre concassé, fleur de sel.',
    'Tender beef sirloin steak, herb butter, cracked black pepper, sea salt.',
    46000,
    '/src/assets/images/ut_grilled_beef_steak_1796243870223.jpg',
    true,
    true,
    false,
    0,
    18
  ),
  (
    'tt-03',
    'tiptop-lubumbashi-mx7xcm2a',
    'tt-popular-picks',
    'Classic Beef Burger',
    'Classic Beef Burger',
    'Steak de bœuf juteux, cheddar affiné, laitue croquante et sauce lounge TIPTOP (tarif de démonstration).',
    'Juicy beef patty with aged cheddar, crisp lettuce, and TIPTOP lounge sauce (demo price).',
    'Pain brioché toasté, steak de bœuf, cheddar, tomate, laitue, sauce maison.',
    'Toasted brioche bun, beef patty, cheddar, tomato, crisp lettuce, house sauce.',
    27000,
    '/src/assets/images/sb4_classic_smash_1794944690760.jpg',
    true,
    true,
    false,
    0,
    14
  ),
  (
    'tt-04',
    'tiptop-lubumbashi-mx7xcm2a',
    'tt-popular-picks',
    'BBQ Beef Ribs',
    'BBQ Beef Ribs',
    'Travers de bœuf caramélisés lentement à la flamme et laqués au barbecue fumé (tarif de démonstration).',
    'Slow-braised flame-seared beef ribs glazed in smoky house BBQ sauce (demo price).',
    'Travers de bœuf, glaçage barbecue fumé, épices douces, ciboulette.',
    'Beef ribs, smoky barbecue glaze, sweet spice rub, fresh chives.',
    48000,
    '/src/assets/images/kin2_woodfired_ribs_1794944702631.jpg',
    true,
    true,
    false,
    1,
    24
  ),
  (
    'tt-05',
    'tiptop-lubumbashi-mx7xcm2a',
    'tt-popular-picks',
    'Grilled Prawns',
    'Grilled Prawns',
    'Grosses crevettes grillées à l''ail, citron et beurre persillé (tarif de démonstration).',
    'Jumbo flame-grilled prawns finished with roasted garlic, lemon, and herb butter (demo price).',
    'Grosses crevettes entières, beurre aillé, persil plat, quartier de citron.',
    'Whole jumbo prawns, garlic butter, flat-leaf parsley, charred lemon wedge.',
    52000,
    '/src/assets/images/tt_grilled_prawns_1796326000686.jpg',
    true,
    true,
    false,
    1,
    16
  ),

  -- 2. STARTERS (5 produits)
  (
    'tt-06',
    'tiptop-lubumbashi-mx7xcm2a',
    'tt-starters',
    'BBQ Chicken Wings',
    'BBQ Chicken Wings',
    'Ailes de poulet dorées nappées d''une sauce barbecue brillante et graines de sésame (tarif de démonstration).',
    'Crispy golden chicken wings tossed in glossy smoky BBQ glaze (demo price).',
    'Ailes de poulet, sauce BBQ maison, sésame grillé, sauce ranch.',
    'Chicken wings, house BBQ glaze, toasted sesame, creamy ranch dip.',
    21000,
    '/src/assets/images/cw2_bbq_wings_1794944692966.jpg',
    true,
    false,
    false,
    1,
    12
  ),
  (
    'tt-07',
    'tiptop-lubumbashi-mx7xcm2a',
    'tt-starters',
    'Crispy Calamari',
    'Crispy Calamari',
    'Anneaux de calamar croustillants servis avec citron frais et sauce tartare citronnée (tarif de démonstration).',
    'Lightly dusted crisp calamari rings served with lemon and herb aioli (demo price).',
    'Calamars frais, panure légère dorée, aïoli citronné, persil, citron.',
    'Fresh calamari rings, crisp golden coating, lemon herb aioli, fresh parsley.',
    24000,
    '/src/assets/images/tt_crispy_calamari_1796326001787.jpg',
    true,
    false,
    false,
    0,
    11
  ),
  (
    'tt-08',
    'tiptop-lubumbashi-mx7xcm2a',
    'tt-starters',
    'Garlic Bread',
    'Garlic Bread',
    'Tranches de pain artisanal dorées au beurre d''ail rôti et persil frais (tarif de démonstration).',
    'Toasted artisan bread brushed with roasted garlic herb butter (demo price).',
    'Pain artisanal toasté, beurre à l''ail rôti, persil frais, pointe de parmesan.',
    'Toasted artisan bread, roasted garlic butter, fresh parsley, parmesan touch.',
    12000,
    '/src/assets/images/ut_mozzarella_sticks_1796242441619.jpg',
    true,
    false,
    false,
    0,
    8
  ),
  (
    'tt-09',
    'tiptop-lubumbashi-mx7xcm2a',
    'tt-starters',
    'Chicken Strips',
    'Chicken Strips',
    'Aiguillettes de poulet panées croustillantes accompagnées de sauce miel-moutarde (tarif de démonstration).',
    'Golden crunchy tender chicken strips served with honey mustard dip (demo price).',
    'Filet de poulet tendre, chapelure dorée épicée, sauce miel-moutarde.',
    'Tender chicken breast strips, seasoned golden crumb, honey mustard dip.',
    20000,
    '/src/assets/images/cat_chicken_wings_1794942900800.jpg',
    true,
    false,
    false,
    0,
    11
  ),
  (
    'tt-10',
    'tiptop-lubumbashi-mx7xcm2a',
    'tt-starters',
    'Loaded Nachos',
    'Loaded Nachos',
    'Tortillas croustillantes gratinées au fromage fondant, salsa fraîche et crème acidulée (tarif de démonstration).',
    'Crispy corn tortillas layered with melted cheese, fresh salsa, and sour cream (demo price).',
    'Chips de maïs, fromage fondu, tomates concassées, jalapeños doux, crème fraîche.',
    'Corn tortilla chips, melted cheese, fresh tomato salsa, mild jalapeños, sour cream.',
    22000,
    '/src/assets/images/ut_urban_nachos_1796243871915.jpg',
    true,
    false,
    false,
    1,
    10
  ),

  -- 3. SIGNATURE GRILL (4 produits — Spécialités mises en avant)
  (
    'tt-11',
    'tiptop-lubumbashi-mx7xcm2a',
    'tt-signature-grill',
    'Premium Ribeye Steak',
    'Premium Ribeye Steak',
    'Entrecôte persillée grillée au charbon de bois avec beurre aux herbes et sauce au poivre (tarif de démonstration).',
    'Chargrilled marbled ribeye steak served with herb butter and peppercorn jus (demo price).',
    'Entrecôte de bœuf maturée, beurre aux fines herbes, sauce poivre noir.',
    'Aged marbled beef ribeye, fine herb butter, classic black peppercorn sauce.',
    58000,
    '/src/assets/images/ut_grilled_beef_steak_1796243870223.jpg',
    true,
    false,
    true,
    0,
    20
  ),
  (
    'tt-12',
    'tiptop-lubumbashi-mx7xcm2a',
    'tt-signature-grill',
    'Grilled Lamb Chops',
    'Grilled Lamb Chops',
    'Côtelettes d''agneau saisies au romarin et ail confit, servies rosées à cœur (tarif de démonstration).',
    'Herb-crusted flame-grilled lamb chops marinated with rosemary and garlic (demo price).',
    'Côtelettes d''agneau tendres, romarin frais, ail, huile d''olive, jus réduit.',
    'Tender lamb chops, fresh rosemary, garlic, olive oil, savory reduction.',
    54000,
    '/src/assets/images/tt_lamb_chops_1796326000692.jpg',
    true,
    false,
    true,
    0,
    18
  ),
  (
    'tt-13',
    'tiptop-lubumbashi-mx7xcm2a',
    'tt-signature-grill',
    'Mixed Grill Platter',
    'Mixed Grill Platter',
    'Grand assortiment de steak de bœuf, travers BBQ et poulet peri-peri avec garnitures (tarif de démonstration).',
    'Generous sharing platter of seared beef steak, BBQ ribs, and peri-peri chicken (demo price).',
    'Bœuf grillé, travers caramélisés, poulet mariné, légumes grillés, sauces maison.',
    'Grilled beef cuts, smoky ribs, marinated chicken, grilled vegetables, house dips.',
    68000,
    '/src/assets/images/ut_mixed_grill_1796242442630.jpg',
    true,
    false,
    true,
    1,
    24
  ),
  (
    'tt-14',
    'tiptop-lubumbashi-mx7xcm2a',
    'tt-signature-grill',
    'Grilled Salmon',
    'Grilled Salmon',
    'Pavé de saumon grillé sur peau croustillante, beurre citronné et asperges vertes (tarif de démonstration).',
    'Crisp-skin grilled salmon fillet with lemon herb drizzle and charred greens (demo price).',
    'Pavé de saumon frais, beurre citron-aneth, asperges, poivre blanc.',
    'Fresh salmon fillet, lemon dill butter, grilled asparagus, white pepper.',
    55000,
    '/src/assets/images/tt_grilled_salmon_fish_1796325999965.jpg',
    true,
    false,
    true,
    0,
    16
  ),

  -- 4. MAIN COURSES (4 produits)
  (
    'tt-15',
    'tiptop-lubumbashi-mx7xcm2a',
    'tt-main-courses',
    'Creamy Chicken Pasta',
    'Creamy Chicken Pasta',
    'Pâtes fraîches nappées de crème au parmesan et lamelles de poulet grillé (tarif de démonstration).',
    'Silky pasta tossed in rich parmesan cream sauce with sliced grilled chicken (demo price).',
    'Pâtes fettuccine, poulet grillé, crème fraîche, parmesan affiné, persil.',
    'Fettuccine pasta, grilled chicken breast, rich cream, aged parmesan, parsley.',
    32000,
    '/src/assets/images/ut_creamy_pasta_1796242443568.jpg',
    true,
    false,
    false,
    0,
    15
  ),
  (
    'tt-16',
    'tiptop-lubumbashi-mx7xcm2a',
    'tt-main-courses',
    'Beef Stir Fry',
    'Beef Stir Fry',
    'Émincé de bœuf sauté minute au wok avec légumes croquants et riz parfumé (tarif de démonstration).',
    'Wok-seared tender beef strips with crisp vegetables and fragrant rice (demo price).',
    'Émincé de bœuf, poivrons, brocoli, sauce soja douce au gingembre, riz.',
    'Tender beef strips, bell peppers, broccoli, ginger soy glaze, steamed rice.',
    36000,
    '/src/assets/images/ut_beef_rice_bowl_1796242443681.jpg',
    true,
    false,
    false,
    1,
    15
  ),
  (
    'tt-17',
    'tiptop-lubumbashi-mx7xcm2a',
    'tt-main-courses',
    'Grilled Fish',
    'Grilled Fish',
    'Filet de poisson blanc grillé aux épices douces, servi avec légumes et citron (tarif de démonstration).',
    'Delicately seasoned grilled white fish fillet served with citrus and vegetables (demo price).',
    'Filet de poisson frais, citron, coriandre, beurre léger, légumes du jour.',
    'Fresh white fish fillet, lemon, cilantro, light herb butter, seasonal vegetables.',
    38000,
    '/src/assets/images/tt_grilled_salmon_fish_1796325999965.jpg',
    true,
    false,
    false,
    0,
    16
  ),
  (
    'tt-18',
    'tiptop-lubumbashi-mx7xcm2a',
    'tt-main-courses',
    'Chicken Supreme',
    'Chicken Supreme',
    'Suprême de volaille rôti servi avec sauce crémeuse aux champignons et garniture du chef (tarif de démonstration).',
    'Pan-roasted chicken supreme with velvety mushroom cream sauce and chef sides (demo price).',
    'Suprême de poulet, sauce crème aux champignons, thym, garniture maison.',
    'Roasted chicken supreme, creamy mushroom sauce, thyme, chef accompaniment.',
    34000,
    '/src/assets/images/ut_chicken_bowl_1796243872997.jpg',
    true,
    false,
    false,
    0,
    17
  ),

  -- 5. BURGERS & SANDWICHES (4 produits)
  (
    'tt-19',
    'tiptop-lubumbashi-mx7xcm2a',
    'tt-burgers-sandwiches',
    'Double Cheese Burger',
    'Double Cheese Burger',
    'Double steak de bœuf smashé, double cheddar fondant et cornichons croquants (tarif de démonstration).',
    'Double smashed beef patties layered with double melted cheddar and pickles (demo price).',
    'Pain brioché, double steak de bœuf, double cheddar, oignons rouges, sauce burger.',
    'Brioche bun, double beef patties, double cheddar, red onion, house burger sauce.',
    34000,
    '/src/assets/images/ut_double_cheese_smash_1796243870189.jpg',
    true,
    false,
    false,
    0,
    15
  ),
  (
    'tt-20',
    'tiptop-lubumbashi-mx7xcm2a',
    'tt-burgers-sandwiches',
    'Crispy Chicken Burger',
    'Crispy Chicken Burger',
    'Filet de poulet pané croustillant, salade fraîche et mayonnaise citronnée (tarif de démonstration).',
    'Crispy golden fried chicken fillet with fresh greens and herb mayo (demo price).',
    'Pain brioché, filet de poulet croustillant, laitue, cornichons, mayo aux herbes.',
    'Brioche bun, crispy chicken fillet, crisp lettuce, pickles, herb mayonnaise.',
    28000,
    '/src/assets/images/cat_chicken_burgers_1794942900217.jpg',
    true,
    false,
    false,
    0,
    13
  ),
  (
    'tt-21',
    'tiptop-lubumbashi-mx7xcm2a',
    'tt-burgers-sandwiches',
    'Club Sandwich',
    'Club Sandwich',
    'Club sandwich triple étage au poulet grillé, œuf, fromage, tomate et laitue (tarif de démonstration).',
    'Triple-decker toasted club sandwich with grilled chicken, egg, cheese, and greens (demo price).',
    'Pain toasté, poulet grillé, fromage fondant, œuf, laitue, tomate, sauce légère.',
    'Toasted club bread, grilled chicken, cheese, egg, crisp lettuce, ripe tomato.',
    26000,
    '/src/assets/images/ut_chicken_quesadilla_1796242441750.jpg',
    true,
    false,
    false,
    0,
    12
  ),
  (
    'tt-22',
    'tiptop-lubumbashi-mx7xcm2a',
    'tt-burgers-sandwiches',
    'BBQ Burger',
    'BBQ Burger',
    'Burger de bœuf grillé, cheddar fondant, oignons caramélisés et sauce BBQ fumée (tarif de démonstration).',
    'Flame-grilled beef burger topped with cheddar, caramelized onions, and smoky BBQ glaze (demo price).',
    'Pain brioché, bœuf grillé, cheddar, oignons caramélisés, sauce BBQ fumée.',
    'Brioche bun, grilled beef patty, cheddar, caramelized onions, smoky BBQ glaze.',
    31000,
    '/src/assets/images/kin1_gombe_smoke_burger_1794944702503.jpg',
    true,
    false,
    false,
    1,
    14
  ),

  -- 6. SIDES (5 produits)
  (
    'tt-23',
    'tiptop-lubumbashi-mx7xcm2a',
    'tt-sides',
    'French Fries',
    'French Fries',
    'Frites dorées et croustillantes subtilement assaisonnées au sel fin (tarif de démonstration).',
    'Crisp golden hand-cut potato fries finished with sea salt (demo price).',
    'Pommes de terre sélectionnées, huile de friture légère, sel marin.',
    'Selected potatoes, crisp fry finish, fine sea salt.',
    10000,
    '/src/assets/images/sd2_rosemary_fries_1794944694294.jpg',
    true,
    false,
    false,
    0,
    8
  ),
  (
    'tt-24',
    'tiptop-lubumbashi-mx7xcm2a',
    'tt-sides',
    'Mashed Potatoes',
    'Mashed Potatoes',
    'Purée de pommes de terre onctueuse montée au beurre frais et ciboulette (tarif de démonstration).',
    'Velvety whipped mashed potatoes enriched with butter and chives (demo price).',
    'Pommes de terre, beurre doux, crème légère, ciboulette ciselée.',
    'Creamy potatoes, sweet butter, light cream, fresh chopped chives.',
    12000,
    '/src/assets/images/cat_sides_1794942900967.jpg',
    true,
    false,
    false,
    0,
    8
  ),
  (
    'tt-25',
    'tiptop-lubumbashi-mx7xcm2a',
    'tt-sides',
    'Grilled Vegetables',
    'Grilled Vegetables',
    'Légumes de saison grillés à la flamme, filet d''huile d''olive et thym (tarif de démonstration).',
    'Charred seasonal market vegetables tossed with olive oil and fresh thyme (demo price).',
    'Courgettes, poivrons, maïs grillé, tomates cerises, huile d''olive, thym.',
    'Zucchini, bell peppers, charred corn, cherry tomatoes, olive oil, thyme.',
    13000,
    '/src/assets/images/sd4_cajun_corn_ribs_1794944694809.jpg',
    true,
    false,
    false,
    0,
    10
  ),
  (
    'tt-26',
    'tiptop-lubumbashi-mx7xcm2a',
    'tt-sides',
    'Steamed Rice',
    'Steamed Rice',
    'Riz blanc long grain cuit à la vapeur avec une pointe de beurre herbacé (tarif de démonstration).',
    'Fluffy aromatic steamed long-grain rice with delicate herb butter (demo price).',
    'Riz long grain parfumé, eau filtrée, beurre léger, persil.',
    'Fragrant long-grain rice, pure steam finish, light butter, parsley.',
    9000,
    '/src/assets/images/ut_grilled_beef_rice_1796243870688.jpg',
    true,
    false,
    false,
    0,
    7
  ),
  (
    'tt-27',
    'tiptop-lubumbashi-mx7xcm2a',
    'tt-sides',
    'Side Salad',
    'Side Salad',
    'Jeunes pousses croquantes, tomates cerises, concombre et vinaigrette citronnée (tarif de démonstration).',
    'Crisp garden greens with cherry tomatoes, cucumber, and citrus vinaigrette (demo price).',
    'Laitue fraîche, roquette, tomates cerises, concombres, vinaigrette maison.',
    'Fresh greens, cherry tomatoes, crisp cucumber, light citrus vinaigrette.',
    11000,
    '/src/assets/images/cat_salads_1794942901254.jpg',
    true,
    false,
    false,
    0,
    6
  ),

  -- 7. DESSERTS (5 produits)
  (
    'tt-28',
    'tiptop-lubumbashi-mx7xcm2a',
    'tt-desserts',
    'Chocolate Cake',
    'Chocolate Cake',
    'Moelleux intense au chocolat noir servi tiède avec ganache veloutée (tarif de démonstration).',
    'Decadent dark chocolate layer cake finished with smooth cocoa ganache (demo price).',
    'Chocolat noir 70 %, cacao pur, crème, beurre, sucre de canne.',
    '70% dark chocolate, pure cocoa, cream, butter, cane sugar.',
    17000,
    '/src/assets/images/ds4_cookie_skillet_1794944698369.jpg',
    true,
    false,
    false,
    0,
    8
  ),
  (
    'tt-29',
    'tiptop-lubumbashi-mx7xcm2a',
    'tt-desserts',
    'Cheesecake',
    'Cheesecake',
    'Cheesecake onctueux à la vanille sur base de biscuit sablé doré (tarif de démonstration).',
    'Velvety vanilla bean cheesecake on a crisp golden biscuit base (demo price).',
    'Fromage frais crémeux, vanille, biscuit beurre, coulis léger.',
    'Smooth cream cheese, vanilla bean, butter biscuit crust, light drizzle.',
    18000,
    '/src/assets/images/ds3_vanilla_cheesecake_1794944697535.jpg',
    true,
    false,
    false,
    0,
    6
  ),
  (
    'tt-30',
    'tiptop-lubumbashi-mx7xcm2a',
    'tt-desserts',
    'Vanilla Ice Cream',
    'Vanilla Ice Cream',
    'Boules de crème glacée artisanale à la vanille Bourbon et tuile croquante (tarif de démonstration).',
    'Artisanal Bourbon vanilla bean ice cream served chilled with crisp wafer (demo price).',
    'Crème fraîche, gousse de vanille Bourbon, lait entier, gaufrette fine.',
    'Fresh dairy cream, Bourbon vanilla pod, whole milk, crisp wafer.',
    12000,
    '/src/assets/images/ms2_cookies_cream_shake_1794944697425.jpg',
    true,
    false,
    false,
    0,
    4
  ),
  (
    'tt-31',
    'tiptop-lubumbashi-mx7xcm2a',
    'tt-desserts',
    'Chocolate Brownie',
    'Chocolate Brownie',
    'Brownie fondant au chocolat noir et éclats de cacao, servi avec coulis chaud (tarif de démonstration).',
    'Warm fudgy dark chocolate brownie drizzled with velvety sauce (demo price).',
    'Chocolat noir, beurre frais, éclats de cacao, pointe de vanille.',
    'Dark chocolate, fresh butter, roasted cocoa nibs, vanilla hint.',
    16000,
    '/src/assets/images/cat_desserts_1794942901404.jpg',
    true,
    false,
    false,
    0,
    7
  ),
  (
    'tt-32',
    'tiptop-lubumbashi-mx7xcm2a',
    'tt-desserts',
    'Fruit Salad',
    'Fruit Salad',
    'Assortiment de fruits tropicaux frais de saison parfumés à la menthe (tarif de démonstration).',
    'Chilled medley of fresh seasonal tropical fruits with garden mint (demo price).',
    'Ananas, mangue, pastèque, papaye, menthe fraîche, jus de citron vert.',
    'Pineapple, mango, watermelon, papaya, fresh mint, lime zest.',
    14000,
    '/src/assets/images/sl4_texmex_salad_1794944697333.jpg',
    true,
    false,
    false,
    0,
    6
  ),

  -- 8. SOFT DRINKS & JUICES (7 produits)
  (
    'tt-33',
    'tiptop-lubumbashi-mx7xcm2a',
    'tt-soft-drinks-juices',
    'Coca-Cola',
    'Coca-Cola',
    'Coca-Cola bien glacé servi avec rondelle de citron et glaçons (tarif de démonstration).',
    'Ice-cold Coca-Cola served with fresh lime slice over crystal ice (demo price).',
    'Coca-Cola 33 cl, glaçons, rondelle de citron.',
    'Chilled Coca-Cola 330ml, crystal ice, lemon slice.',
    6000,
    '/src/assets/images/dr4_water_soda_chilled_1794944700859.jpg',
    true,
    false,
    false,
    0,
    2
  ),
  (
    'tt-34',
    'tiptop-lubumbashi-mx7xcm2a',
    'tt-soft-drinks-juices',
    'Fanta',
    'Fanta',
    'Fanta Orange fruité servi très frais sur lit de glaçons (tarif de démonstration).',
    'Chilled sparkling Fanta Orange served cold over ice (demo price).',
    'Fanta Orange 33 cl, glaçons, zeste d''orange.',
    'Chilled Fanta Orange 330ml, ice cubes, orange garnish.',
    6000,
    '/src/assets/images/dr2_blood_orange_tonic_1794944702235.jpg',
    true,
    false,
    false,
    0,
    2
  ),
  (
    'tt-35',
    'tiptop-lubumbashi-mx7xcm2a',
    'tt-soft-drinks-juices',
    'Sprite',
    'Sprite',
    'Sprite citron-citron vert pétillant servi glacé (tarif de démonstration).',
    'Crisp lemon-lime Sprite served ice cold with fresh lime (demo price).',
    'Sprite 33 cl, glaçons, feuille de menthe, citron vert.',
    'Chilled Sprite 330ml, ice cubes, fresh lime slice, mint.',
    6000,
    '/src/assets/images/tt_virgin_mojito_1796326001092.jpg',
    true,
    false,
    false,
    0,
    2
  ),
  (
    'tt-36',
    'tiptop-lubumbashi-mx7xcm2a',
    'tt-soft-drinks-juices',
    'Fresh Orange Juice',
    'Fresh Orange Juice',
    'Pur jus d''oranges mûres pressées à la demande, 100 % naturel (tarif de démonstration).',
    '100% pure freshly squeezed chilled orange juice pressed to order (demo price).',
    'Oranges fraîches pressées minute, sans sucre ajouté.',
    'Freshly squeezed ripe oranges, served chilled with no added sugar.',
    10000,
    '/src/assets/images/dr2_blood_orange_tonic_1794944702235.jpg',
    true,
    false,
    false,
    0,
    4
  ),
  (
    'tt-37',
    'tiptop-lubumbashi-mx7xcm2a',
    'tt-soft-drinks-juices',
    'Fresh Pineapple Juice',
    'Fresh Pineapple Juice',
    'Jus d''ananas frais pressé minute avec note subtile de menthe (tarif de démonstration).',
    'Freshly pressed tropical pineapple juice served chilled with mint hint (demo price).',
    'Ananas frais pressé minute, glaçons, feuille de menthe.',
    'Freshly pressed ripe pineapple, ice, fresh mint garnish.',
    10000,
    '/src/assets/images/dr3_pineapple_ginger_fizz_1794944700180.jpg',
    true,
    false,
    false,
    0,
    4
  ),
  (
    'tt-38',
    'tiptop-lubumbashi-mx7xcm2a',
    'tt-soft-drinks-juices',
    'Mineral Water',
    'Mineral Water',
    'Eau minérale plate pure servie fraîche ou à température ambiante (tarif de démonstration).',
    'Pure still mineral water served chilled or ambient (demo price).',
    'Eau minérale naturelle 50 cl.',
    'Natural still mineral water 500ml.',
    4000,
    '/src/assets/images/dr4_water_soda_chilled_1794944700859.jpg',
    true,
    false,
    false,
    0,
    2
  ),
  (
    'tt-39',
    'tiptop-lubumbashi-mx7xcm2a',
    'tt-soft-drinks-juices',
    'Sparkling Water',
    'Sparkling Water',
    'Eau minérale finement pétillante servie glacée avec rondelle de citron (tarif de démonstration).',
    'Crisp lightly carbonated sparkling mineral water with lemon wedge (demo price).',
    'Eau minérale gazeuse 50 cl, citron vert frais.',
    'Sparkling mineral water 500ml, fresh lime wedge.',
    5000,
    '/src/assets/images/dr4_water_soda_chilled_1794944700859.jpg',
    true,
    false,
    false,
    0,
    2
  ),

  -- 9. MOCKTAILS & COCKTAILS (4 produits)
  (
    'tt-40',
    'tiptop-lubumbashi-mx7xcm2a',
    'tt-mocktails-cocktails',
    'Virgin Mojito',
    'Virgin Mojito',
    'Menthe fraîche pilée, citron vert pressé, sucre de canne et eau pétillante sur glace pilée (tarif de démonstration).',
    'Crushed garden mint, fresh lime, cane syrup, and sparkling water over crushed ice (demo price).',
    'Menthe fraîche, jus de citron vert, sirop de canne, eau gazeuse, glace pilée.',
    'Fresh garden mint, squeezed lime, cane syrup, sparkling soda, crushed ice.',
    14000,
    '/src/assets/images/tt_virgin_mojito_1796326001092.jpg',
    true,
    true,
    false,
    0,
    5
  ),
  (
    'tt-41',
    'tiptop-lubumbashi-mx7xcm2a',
    'tt-mocktails-cocktails',
    'Strawberry Delight',
    'Strawberry Delight',
    'Mocktail velouté aux fraises fraîches, citron doux et touche vanillée glacée (tarif de démonstration).',
    'Velvety chilled strawberry blend lifted with fresh citrus and cream hint (demo price).',
    'Fraises fraîches, coulis de fruits rouges, citron vert, glace.',
    'Fresh strawberries, berry purée, lime twist, crushed ice.',
    15000,
    '/src/assets/images/ms4_strawberry_shake_1794944698685.jpg',
    true,
    false,
    false,
    0,
    5
  ),
  (
    'tt-42',
    'tiptop-lubumbashi-mx7xcm2a',
    'tt-mocktails-cocktails',
    'Tropical Sunrise',
    'Tropical Sunrise',
    'Mariage lumineux d''ananas, mangue et grenadine servi frais façon lounge (tarif de démonstration).',
    'Layered pineapple, mango, and grenadine lounge refresher over ice (demo price).',
    'Jus d''ananas, nectar de mangue, sirop de grenadine, rondelle d''orange.',
    'Pineapple juice, mango nectar, grenadine sunrise swirl, orange wheel.',
    15000,
    '/src/assets/images/dr3_pineapple_ginger_fizz_1794944700180.jpg',
    true,
    false,
    false,
    0,
    5
  ),
  (
    'tt-43',
    'tiptop-lubumbashi-mx7xcm2a',
    'tt-mocktails-cocktails',
    'Passion Fruit Cooler',
    'Passion Fruit Cooler',
    'Fruit de la passion parfumé, hibiscus léger et tonic glacé rafraîchissant (tarif de démonstration).',
    'Aromatic passion fruit cooler balanced with hibiscus and chilled tonic (demo price).',
    'Pulpe de fruit de la passion, infusion d''hibiscus, citron vert, tonic.',
    'Fresh passion fruit pulp, light hibiscus infusion, lime, chilled tonic.',
    14000,
    '/src/assets/images/kin4_bissap_lemongrass_1794944703126.jpg',
    true,
    false,
    false,
    0,
    5
  )
on conflict (id) do update
  set category_id = excluded.category_id,
      name_fr = excluded.name_fr,
      name_en = excluded.name_en,
      description_fr = excluded.description_fr,
      description_en = excluded.description_en,
      ingredients_fr = excluded.ingredients_fr,
      ingredients_en = excluded.ingredients_en,
      price_fc = excluded.price_fc,
      image_url = excluded.image_url,
      is_available = excluded.is_available,
      is_popular = excluded.is_popular,
      is_specialty = excluded.is_specialty,
      spice_level = excluded.spice_level,
      prep_minutes = excluded.prep_minutes,
      updated_at = now()
  where public.menu_items.restaurant_id = 'tiptop-lubumbashi-mx7xcm2a';

-- ============================================================================
-- 4. CONTRÔLES POST-ÉCRITURE AVANT VALIDATION ATOMIQUE (ROLLBACK SI ANOMALIE)
-- ============================================================================
do $$
declare
  v_tt_cats int;
  v_tt_items int;
  v_tt_hero text;
  v_tt_primary text;
  v_tt_secondary text;
  v_global_after int;
  v_global_before int;
  v_guard record;
  v_cur_name text;
  v_cur_owner uuid;
  v_cur_updated timestamptz;
  v_cur_hero text;
  v_cur_primary text;
  v_cur_secondary text;
  v_cur_items int;
  v_cur_cats int;
begin
  select count(*) into v_tt_cats
  from public.categories
  where restaurant_id = 'tiptop-lubumbashi-mx7xcm2a';

  select count(*) into v_tt_items
  from public.menu_items m
  where m.restaurant_id = 'tiptop-lubumbashi-mx7xcm2a'
    and exists (
      select 1 from public.categories c
      where c.id = m.category_id
        and c.restaurant_id = 'tiptop-lubumbashi-mx7xcm2a'
    );

  select hero_image, primary_color, secondary_color
    into v_tt_hero, v_tt_primary, v_tt_secondary
  from public.restaurants
  where id = 'tiptop-lubumbashi-mx7xcm2a';

  if v_tt_cats <> 9 or v_tt_items <> 43 then
    raise exception 'Contrôle TIPTOP échoué (catégories=%, produits=%). Rollback effectué.',
      v_tt_cats, v_tt_items;
  end if;

  if exists (
    select 1 from public.menu_items
    where restaurant_id = 'tiptop-lubumbashi-mx7xcm2a'
      and is_available = false
  ) then
    raise exception 'Un produit TIPTOP est inactif. Rollback effectué.';
  end if;

  if coalesce(v_tt_hero, '') = '' or not public.is_safe_media_url(v_tt_hero) or v_tt_hero = any(
    select image_url from public.menu_items where restaurant_id = 'tiptop-lubumbashi-mx7xcm2a'
  ) then
    raise exception 'Photo principale TIPTOP invalide ou dupliquée (%). Rollback effectué.', v_tt_hero;
  end if;

  if v_tt_primary <> '#263D35' or v_tt_secondary <> '#71877D' then
    raise exception 'Palette TIPTOP invalide (primary=%, secondary=%). Rollback effectué.', v_tt_primary, v_tt_secondary;
  end if;

  select global_cats_count into v_global_before from _global_cats_guard;
  select count(*) into v_global_after from public.categories where restaurant_id is null;
  if v_global_after <> v_global_before then
    raise exception 'Modification inattendue des catégories globales. Rollback effectué.';
  end if;

  if exists (
    select 1 from _profiles_guard g
    cross join (
      select
        count(*) as total_profiles,
        count(*) filter (where role = 'super_admin' and is_active = true) as active_super_admins,
        md5(coalesce(string_agg(id::text || ':' || role || ':' || coalesce(restaurant_id, '') || ':' || is_active::text, '|' order by id), '')) as profiles_digest
      from public.profiles
    ) cur
    where cur.total_profiles <> g.total_profiles
       or cur.active_super_admins <> g.active_super_admins
       or cur.profiles_digest <> g.profiles_digest
  ) then
    raise exception 'Sécurité comptes déclenchée : modification inattendue sur public.profiles. Rollback effectué.';
  end if;

  for v_guard in select * from _existing_venues_guard loop
    select
      r.name,
      r.owner_id,
      r.updated_at,
      r.hero_image,
      r.primary_color,
      r.secondary_color,
      (select count(*) from public.menu_items m where m.restaurant_id = r.id),
      (select count(*) from public.categories c where c.restaurant_id = r.id)
    into
      v_cur_name,
      v_cur_owner,
      v_cur_updated,
      v_cur_hero,
      v_cur_primary,
      v_cur_secondary,
      v_cur_items,
      v_cur_cats
    from public.restaurants r
    where r.id = v_guard.id;

    if v_cur_name is distinct from v_guard.name
       or v_cur_owner is distinct from v_guard.owner_id
       or v_cur_updated is distinct from v_guard.rest_updated_at
       or v_cur_hero is distinct from v_guard.rest_hero_image
       or v_cur_primary is distinct from v_guard.primary_color
       or v_cur_secondary is distinct from v_guard.secondary_color
       or v_cur_items <> v_guard.items_count
       or v_cur_cats <> v_guard.own_cats_count then
      raise exception 'Sécurité isolation déclenchée sur % : modification détectée. Rollback effectué.', v_guard.id;
    end if;
  end loop;
end $$;

commit;

-- ============================================================================
-- 5. VÉRIFICATIONS FINALES (LECTURE SEULE — TIPTOP, ROCOMAMAS, URBAN TABLE)
-- ============================================================================
select
  r.id,
  r.name,
  r.is_active,
  r.primary_color,
  r.secondary_color,
  r.hero_image,
  count(distinct c.id) as own_categories_count,
  count(distinct m.id) as items_count,
  count(distinct m.id) filter (where m.is_available) as available_items_count,
  count(distinct m.id) filter (where m.is_popular) as popular_items_count,
  count(distinct m.id) filter (where m.is_specialty) as specialty_items_count
from public.restaurants r
left join public.categories c on c.restaurant_id = r.id
left join public.menu_items m on m.restaurant_id = r.id
where r.id in ('tiptop-lubumbashi-mx7xcm2a', 'rocomamas-lubumbashi', 'urban-table-lubumbashi-mx6ig4yy')
group by r.id, r.name, r.is_active, r.primary_color, r.secondary_color, r.hero_image
order by r.name;
