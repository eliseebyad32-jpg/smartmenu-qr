-- ============================================================================
-- SMARTMENU QR — Chargement sécurisé du menu complet d'URBAN TABLE (Lubumbashi)
-- Transaction atomique, idempotente & non destructive :
--   - Cible EXCLUSIVEMENT l'établissement 'urban-table-lubumbashi-mx6ig4yy'
--   - ON CONFLICT verrouillés par WHERE ... restaurant_id = 'urban-table-lubumbashi-mx6ig4yy'
--     (impossible de déplacer ou modifier RocoMamas ou tout autre restaurant)
--   - 36 visuels distincts (1 photo principale + 35 plats sans aucun doublon)
--
-- IMPORTANT : Ne modifie aucune donnée de 'rocomamas-lubumbashi'.
-- Exécution : Supabase Dashboard → SQL Editor → Coller et exécuter.
-- ============================================================================

begin;

-- ============================================================================
-- 0. GARDE-FOUS PRE-EXÉCUTION & CAPTURE D'ÉTAT DE ROCOMAMAS
-- ============================================================================
create temp table _rocomamas_guard on commit drop as
select
  r.updated_at as rest_updated_at,
  r.hero_image as rest_hero_image,
  (select count(*) from public.menu_items m where m.restaurant_id = 'rocomamas-lubumbashi') as items_count,
  (select count(*) from public.categories c where c.restaurant_id = 'rocomamas-lubumbashi' or c.restaurant_id is null) as cats_count
from public.restaurants r
where r.id = 'rocomamas-lubumbashi';

do $$
declare
  v_conflict_cat text;
  v_conflict_item text;
begin
  if not exists (
    select 1 from public.restaurants where id = 'urban-table-lubumbashi-mx6ig4yy'
  ) then
    raise exception 'Restaurant introuvable : urban-table-lubumbashi-mx6ig4yy. Transaction annulée.';
  end if;

  select c.id into v_conflict_cat
  from public.categories c
  where c.id in (
    'ut-entrees',
    'ut-burgers-signature',
    'ut-burgers-poulet',
    'ut-grillades',
    'ut-plats-gourmands',
    'ut-accompagnements',
    'ut-desserts',
    'ut-boissons'
  )
    and c.restaurant_id is distinct from 'urban-table-lubumbashi-mx6ig4yy'
  limit 1;

  if v_conflict_cat is not null then
    raise exception 'Conflit d''identifiant catégorie (%) appartenant à un autre établissement. Transaction annulée.', v_conflict_cat;
  end if;

  select m.id into v_conflict_item
  from public.menu_items m
  where m.id in (
    'ut-01','ut-02','ut-03','ut-04','ut-05','ut-06','ut-07','ut-08','ut-09','ut-10',
    'ut-11','ut-12','ut-13','ut-14','ut-15','ut-16','ut-17','ut-18','ut-19','ut-20',
    'ut-21','ut-22','ut-23','ut-24','ut-25','ut-26','ut-27','ut-28','ut-29','ut-30',
    'ut-31','ut-32','ut-33','ut-34','ut-35'
  )
    and m.restaurant_id is distinct from 'urban-table-lubumbashi-mx6ig4yy'
  limit 1;

  if v_conflict_item is not null then
    raise exception 'Conflit d''identifiant produit (%) appartenant à un autre établissement. Transaction annulée.', v_conflict_item;
  end if;
end $$;

-- ============================================================================
-- 1. MISE À JOUR DE LA PRÉSENTATION & PHOTO PRINCIPALE D'URBAN TABLE UNIQUEMENT
-- ============================================================================
update public.restaurants
set
  tagline_fr = 'Cuisine urbaine gourmande, burgers signatures et grillades à la flamme au cœur de Lubumbashi.',
  tagline_en = 'Gourmet urban dining, signature craft burgers, and flame-seared grill platters in the heart of Lubumbashi.',
  description_fr = 'Bienvenue chez Urban Table à Lubumbashi sur SMARTMENU QR. Découvrez une carte moderne mêlant entrées croustillantes, burgers signatures, grillades savoureuses, plats gourmands, desserts et boissons fraîches — accessible instantanément par QR code, en ligne comme hors ligne.',
  description_en = 'Welcome to Urban Table in Lubumbashi on SMARTMENU QR. Explore a modern menu crafted with crispy starters, signature burgers, sizzling grill platters, hearty plates, desserts, and chilled drinks — ready via QR code, online or offline.',
  demo_disclaimer_fr = 'Carte officielle Urban Table Lubumbashi · Tarifs en Francs Congolais (FC)',
  demo_disclaimer_en = 'Urban Table Lubumbashi Official Menu · Prices in Congolese Francs (FC)',
  hero_image = '/src/assets/images/hero_urban_table_1796242440601.jpg',
  updated_at = now()
where id = 'urban-table-lubumbashi-mx6ig4yy';

-- ============================================================================
-- 2. LES 8 CATÉGORIES EXCLUSIVES D'URBAN TABLE
--    (ON CONFLICT verrouillé sur restaurant_id = 'urban-table-lubumbashi-mx6ig4yy')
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
    'ut-entrees',
    'urban-table-lubumbashi-mx6ig4yy',
    'Entrées',
    'Starters',
    'Ailes croustillantes, nachos fondants, bâtonnets de mozzarella et quesadillas dorées à partager.',
    'Crispy wings, melted nachos, breaded mozzarella sticks, and golden grilled quesadillas to start.',
    1
  ),
  (
    'ut-burgers-signature',
    'urban-table-lubumbashi-mx6ig4yy',
    'Burgers Signature',
    'Signature Burgers',
    'Burgers gourmets au bœuf saisi, fromages affinés, oignons caramélisés et sauces maison Urban Table.',
    'Craft beef burgers with aged cheeses, caramelized onions, and Urban Table signature sauces.',
    2
  ),
  (
    'ut-burgers-poulet',
    'urban-table-lubumbashi-mx6ig4yy',
    'Burgers & Poulet',
    'Chicken Burgers & Sandwiches',
    'Filets de poulet croustillants ou grillés à la flamme, mariés à nos sauces miel-moutarde et crémeuses.',
    'Crispy fried or flame-grilled chicken fillets paired with honey mustard and creamy house sauces.',
    3
  ),
  (
    'ut-grillades',
    'urban-table-lubumbashi-mx6ig4yy',
    'Grillades',
    'Grill Platters',
    'Pièces de bœuf saisies, travers caramélisés au BBQ et poulet mariné aux épices peri-peri.',
    'Flame-seared beef steaks, smoky BBQ ribs, and spicy peri-peri grilled chicken platters.',
    4
  ),
  (
    'ut-plats-gourmands',
    'urban-table-lubumbashi-mx6ig4yy',
    'Plats Gourmands',
    'Hearty Plates & Bowls',
    'Pâtes crémeuses au poulet, bœuf stroganoff sur riz parfumé et bols complets équilibrés.',
    'Creamy chicken pasta, rich beef stroganoff over steamed rice, and hearty chef bowls.',
    5
  ),
  (
    'ut-accompagnements',
    'urban-table-lubumbashi-mx6ig4yy',
    'Accompagnements',
    'Sides',
    'Frites dorées, loaded cheese fries, rondelles d''oignons croustillantes et salade fraîche.',
    'Golden french fries, loaded cheese fries, crisp onion rings, and fresh garden side salad.',
    6
  ),
  (
    'ut-desserts',
    'urban-table-lubumbashi-mx6ig4yy',
    'Desserts',
    'Desserts',
    'Brownie fondant, cheesecake à la vanille, gaufre au caramel et gâteau au cœur coulant.',
    'Rich chocolate brownie, creamy vanilla cheesecake, caramel waffle, and molten chocolate lava cake.',
    7
  ),
  (
    'ut-boissons',
    'urban-table-lubumbashi-mx6ig4yy',
    'Boissons',
    'Drinks & Shakes',
    'Limonade pressée, jus tropical, thé glacé rafraîchissant et milkshake onctueux à la vanille.',
    'Fresh-pressed lemonade, tropical fruit juice, chilled iced tea, and classic vanilla milkshake.',
    8
  )
on conflict (id) do update
  set name_fr = excluded.name_fr,
      name_en = excluded.name_en,
      description_fr = excluded.description_fr,
      description_en = excluded.description_en,
      sort_order = excluded.sort_order
  where public.categories.restaurant_id = 'urban-table-lubumbashi-mx6ig4yy';

-- ============================================================================
-- 3. LES 35 PRODUITS D'URBAN TABLE (35 photos distinctes, prix en FC)
--    (ON CONFLICT verrouillé sur restaurant_id = 'urban-table-lubumbashi-mx6ig4yy')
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
  -- 1. ENTRÉES (4 produits)
  (
    'ut-01',
    'urban-table-lubumbashi-mx6ig4yy',
    'ut-entrees',
    'Crispy Chicken Wings',
    'Crispy Chicken Wings',
    'Ailes de poulet croustillantes accompagnées d''une sauce maison.',
    'Crispy golden chicken wings served with our signature house dipping sauce.',
    'Ailes de poulet croustillantes, épices douces, sauce maison.',
    'Crispy chicken wings, mild seasoning, house dipping sauce.',
    18000,
    '/src/assets/images/cat_chicken_wings_1794942900800.jpg',
    true,
    true,
    false,
    1,
    12
  ),
  (
    'ut-02',
    'urban-table-lubumbashi-mx6ig4yy',
    'ut-entrees',
    'Urban Nachos',
    'Urban Nachos',
    'Nachos croustillants garnis de fromage fondu, tomates et sauce crémeuse.',
    'Crispy tortilla nachos topped with melted cheese, fresh tomatoes, and creamy house sauce.',
    'Tortillas croustillantes, fromage fondu, tomates fraîches, sauce crémeuse.',
    'Crisp tortilla chips, melted cheese, diced tomatoes, creamy sauce.',
    16000,
    '/src/assets/images/ut_urban_nachos_1796243871915.jpg',
    true,
    false,
    false,
    1,
    10
  ),
  (
    'ut-03',
    'urban-table-lubumbashi-mx6ig4yy',
    'ut-entrees',
    'Mozzarella Sticks',
    'Mozzarella Sticks',
    'Bâtonnets de mozzarella panés et croustillants.',
    'Golden breaded mozzarella cheese sticks served crisp and warm.',
    'Mozzarella fondante, chapelure dorée aux herbes, sauce tomate maison.',
    'Melted mozzarella, golden herb breading, house marinara dip.',
    14000,
    '/src/assets/images/ut_mozzarella_sticks_1796242441619.jpg',
    true,
    false,
    false,
    0,
    9
  ),
  (
    'ut-04',
    'urban-table-lubumbashi-mx6ig4yy',
    'ut-entrees',
    'Chicken Quesadilla',
    'Chicken Quesadilla',
    'Tortilla grillée garnie de poulet, fromage et légumes.',
    'Toasted flour tortilla filled with seasoned grilled chicken, melted cheese, and fresh vegetables.',
    'Tortilla de blé toastée, poulet grillé, fromage fondant, poivrons et légumes.',
    'Toasted tortilla, grilled chicken, melted cheese, peppers and fresh veggies.',
    19000,
    '/src/assets/images/ut_chicken_quesadilla_1796242441750.jpg',
    true,
    false,
    false,
    1,
    12
  ),

  -- 2. BURGERS SIGNATURE (6 produits)
  (
    'ut-05',
    'urban-table-lubumbashi-mx6ig4yy',
    'ut-burgers-signature',
    'Urban Classic Burger',
    'Urban Classic Burger',
    'Burger au bœuf, cheddar, laitue, tomates et sauce spéciale Urban Table.',
    'Juicy beef burger with cheddar cheese, crisp lettuce, ripe tomatoes, and special Urban Table sauce.',
    'Pain brioché toasté, steak de bœuf, cheddar, laitue, tomates, sauce spéciale Urban Table.',
    'Toasted brioche bun, beef patty, cheddar, lettuce, tomato, Urban Table special sauce.',
    25000,
    '/src/assets/images/sb4_classic_smash_1794944690760.jpg',
    true,
    true,
    false,
    0,
    13
  ),
  (
    'ut-06',
    'urban-table-lubumbashi-mx6ig4yy',
    'ut-burgers-signature',
    'Double Cheese Smash',
    'Double Cheese Smash',
    'Double steak de bœuf, double fromage et sauce maison.',
    'Double smashed beef patties layered with double melted cheese and signature house sauce.',
    'Pain brioché, double steak de bœuf smashé, double cheddar fondant, sauce maison.',
    'Brioche bun, double smashed beef patties, double melted cheddar, house sauce.',
    32000,
    '/src/assets/images/ut_double_cheese_smash_1796243870189.jpg',
    true,
    false,
    true,
    0,
    15
  ),
  (
    'ut-07',
    'urban-table-lubumbashi-mx6ig4yy',
    'ut-burgers-signature',
    'Smoky BBQ Burger',
    'Smoky BBQ Burger',
    'Burger au bœuf, cheddar, oignons caramélisés et sauce barbecue.',
    'Flame-seared beef burger with melted cheddar, caramelized onions, and smoky BBQ glaze.',
    'Pain brioché, steak de bœuf grillé, cheddar, oignons caramélisés, sauce barbecue fumée.',
    'Brioche bun, grilled beef patty, cheddar, caramelized onions, smoky BBQ sauce.',
    30000,
    '/src/assets/images/kin1_gombe_smoke_burger_1794944702503.jpg',
    true,
    false,
    false,
    1,
    14
  ),
  (
    'ut-08',
    'urban-table-lubumbashi-mx6ig4yy',
    'ut-burgers-signature',
    'Mushroom Swiss Burger',
    'Mushroom Swiss Burger',
    'Burger au bœuf, champignons sautés et fromage suisse.',
    'Savory beef burger topped with sautéed mushrooms and melted Swiss cheese.',
    'Pain brioché, steak de bœuf, champignons sautés au beurre, fromage suisse fondant.',
    'Brioche bun, beef patty, butter-sautéed mushrooms, melted Swiss cheese.',
    29000,
    '/src/assets/images/pr4_ribs_smash_combo_1794944692560.jpg',
    true,
    false,
    false,
    0,
    14
  ),
  (
    'ut-09',
    'urban-table-lubumbashi-mx6ig4yy',
    'ut-burgers-signature',
    'Spicy Fire Burger',
    'Spicy Fire Burger',
    'Burger épicé au bœuf, fromage, légumes frais et sauce relevée.',
    'Fiery beef burger layered with melted cheese, crisp vegetables, and spicy house sauce.',
    'Pain brioché, steak de bœuf épicé, cheddar, piments doux, légumes frais, sauce relevée.',
    'Brioche bun, spiced beef patty, cheese, fresh greens, fiery house sauce.',
    31000,
    '/src/assets/images/sb3_chili_smash_1794944689258.jpg',
    true,
    false,
    false,
    3,
    14
  ),
  (
    'ut-10',
    'urban-table-lubumbashi-mx6ig4yy',
    'ut-burgers-signature',
    'Big Urban Tower',
    'Big Urban Tower',
    'Grand burger à plusieurs étages avec steaks de bœuf, fromage et garnitures.',
    'Towering multi-layer craft burger stacked with juicy beef patties, melted cheese, and signature toppings.',
    'Pain brioché XL, multiples steaks de bœuf, double fromage, garnitures croquantes, sauce Urban Table.',
    'XL brioche bun, stacked beef patties, double cheese, crisp toppings, Urban Table sauce.',
    38000,
    '/src/assets/images/cat_smash_burgers_1794942900172.jpg',
    true,
    false,
    true,
    1,
    17
  ),

  -- 3. BURGERS & POULET (4 produits)
  (
    'ut-11',
    'urban-table-lubumbashi-mx6ig4yy',
    'ut-burgers-poulet',
    'Crispy Chicken Burger',
    'Crispy Chicken Burger',
    'Poulet croustillant, salade fraîche et sauce crémeuse.',
    'Crispy golden fried chicken fillet with fresh garden greens and creamy house sauce.',
    'Pain brioché, filet de poulet pané croustillant, laitue fraîche, sauce crémeuse.',
    'Brioche bun, crispy breaded chicken fillet, fresh lettuce, creamy sauce.',
    24000,
    '/src/assets/images/cat_chicken_burgers_1794942900217.jpg',
    true,
    true,
    false,
    0,
    13
  ),
  (
    'ut-12',
    'urban-table-lubumbashi-mx6ig4yy',
    'ut-burgers-poulet',
    'Honey Mustard Chicken',
    'Honey Mustard Chicken',
    'Burger au poulet accompagné d''une sauce miel et moutarde.',
    'Tender chicken burger glazed with sweet honey and tangy mustard dressing.',
    'Pain brioché, filet de poulet doré, laitue croquante, sauce miel et moutarde.',
    'Brioche bun, golden chicken fillet, crisp lettuce, honey mustard sauce.',
    27000,
    '/src/assets/images/cb3_honey_bbq_chicken_1794944691065.jpg',
    true,
    false,
    false,
    0,
    13
  ),
  (
    'ut-13',
    'urban-table-lubumbashi-mx6ig4yy',
    'ut-burgers-poulet',
    'Spicy Chicken Deluxe',
    'Spicy Chicken Deluxe',
    'Poulet épicé, fromage, légumes frais et sauce spéciale.',
    'Spiced crispy chicken fillet topped with melted cheese, fresh vegetables, and special sauce.',
    'Pain brioché, poulet épicé croustillant, fromage fondant, légumes frais, sauce spéciale.',
    'Brioche bun, spicy crispy chicken, cheese, fresh vegetables, special sauce.',
    28000,
    '/src/assets/images/cb4_nashville_hot_1794944692558.jpg',
    true,
    false,
    false,
    2,
    14
  ),
  (
    'ut-14',
    'urban-table-lubumbashi-mx6ig4yy',
    'ut-burgers-poulet',
    'Grilled Chicken Sandwich',
    'Grilled Chicken Sandwich',
    'Poulet grillé, laitue, tomates et sauce légère.',
    'Flame-grilled chicken sandwich with crisp lettuce, fresh tomatoes, and light herb dressing.',
    'Pain toasté, filet de poulet grillé, laitue, tomates mûres, sauce légère aux herbes.',
    'Toasted bun, flame-grilled chicken, lettuce, ripe tomatoes, light herb sauce.',
    25000,
    '/src/assets/images/cb2_grilled_periperi_1794944690216.jpg',
    true,
    false,
    false,
    1,
    13
  ),

  -- 4. GRILLADES (5 produits)
  (
    'ut-15',
    'urban-table-lubumbashi-mx6ig4yy',
    'ut-grillades',
    'Urban Mixed Grill',
    'Urban Mixed Grill',
    'Assortiment de viandes grillées accompagné de garnitures.',
    'Generous assorted platter of flame-grilled meats served with chef accompaniments.',
    'Steak de bœuf grillé, poulet mariné, travers grillés, herbes et garnitures.',
    'Grilled beef steak, marinated chicken, smoky ribs, herbs and side garnishes.',
    48000,
    '/src/assets/images/ut_mixed_grill_1796242442630.jpg',
    true,
    false,
    true,
    1,
    22
  ),
  (
    'ut-16',
    'urban-table-lubumbashi-mx6ig4yy',
    'ut-grillades',
    'BBQ Beef Ribs',
    'BBQ Beef Ribs',
    'Travers de bœuf grillés et nappés de sauce barbecue.',
    'Tender flame-grilled beef ribs basted in rich smoky barbecue glaze.',
    'Travers de bœuf grillés, sauce barbecue fumée, épices maison.',
    'Grilled beef ribs, smoky barbecue glaze, house spice rub.',
    45000,
    '/src/assets/images/kin2_woodfired_ribs_1794944702631.jpg',
    true,
    true,
    false,
    1,
    22
  ),
  (
    'ut-17',
    'urban-table-lubumbashi-mx6ig4yy',
    'ut-grillades',
    'Grilled Beef Steak',
    'Grilled Beef Steak',
    'Steak de bœuf grillé accompagné d''une sauce au choix.',
    'Chargrilled tender beef steak served hot with your choice of signature sauce.',
    'Steak de bœuf grillé à la flamme, beurre aux herbes, sauce au poivre.',
    'Flame-grilled beef steak, herb butter finish, peppercorn house sauce.',
    42000,
    '/src/assets/images/ut_grilled_beef_steak_1796243870223.jpg',
    true,
    false,
    false,
    0,
    18
  ),
  (
    'ut-18',
    'urban-table-lubumbashi-mx6ig4yy',
    'ut-grillades',
    'Peri-Peri Chicken',
    'Peri-Peri Chicken',
    'Poulet grillé mariné aux épices et à la sauce peri-peri.',
    'Chargrilled chicken marinated in aromatic spices and zesty peri-peri sauce.',
    'Poulet grillé, marinade aux épices, sauce peri-peri citronnée.',
    'Grilled chicken, aromatic spice rub, zesty peri-peri glaze.',
    32000,
    '/src/assets/images/kin3_pilipili_wings_1794944702658.jpg',
    true,
    false,
    false,
    2,
    18
  ),
  (
    'ut-19',
    'urban-table-lubumbashi-mx6ig4yy',
    'ut-grillades',
    'Grilled Chicken Platter',
    'Grilled Chicken Platter',
    'Assiette de poulet grillé accompagnée de garnitures.',
    'Complete grilled chicken platter served with seasoned accompaniments.',
    'Poulet grillé aux herbes, légumes sautés et garnitures du chef.',
    'Herb-grilled chicken, sautéed greens and chef accompaniments.',
    30000,
    '/src/assets/images/cw3_garlic_parm_wings_1794944693458.jpg',
    true,
    false,
    false,
    0,
    16
  ),

  -- 5. PLATS GOURMANDS (4 produits)
  (
    'ut-20',
    'urban-table-lubumbashi-mx6ig4yy',
    'ut-plats-gourmands',
    'Creamy Chicken Pasta',
    'Creamy Chicken Pasta',
    'Pâtes au poulet accompagnées d''une sauce crémeuse.',
    'Silky pasta tossed with tender grilled chicken and rich parmesan cream sauce.',
    'Pâtes fettuccine, poulet grillé tranché, crème au parmesan, persil frais.',
    'Fettuccine pasta, sliced grilled chicken, parmesan cream sauce, fresh parsley.',
    28000,
    '/src/assets/images/ut_creamy_pasta_1796242443568.jpg',
    true,
    false,
    true,
    0,
    15
  ),
  (
    'ut-21',
    'urban-table-lubumbashi-mx6ig4yy',
    'ut-plats-gourmands',
    'Beef Stroganoff Rice',
    'Beef Stroganoff Rice',
    'Bœuf en sauce crémeuse servi avec du riz.',
    'Tender seared beef strips simmered in creamy mushroom stroganoff sauce over steamed rice.',
    'Émincé de bœuf, champignons, sauce crémeuse stroganoff, riz blanc parfumé.',
    'Seared beef strips, mushrooms, creamy stroganoff sauce, fluffy white rice.',
    35000,
    '/src/assets/images/ut_beef_rice_bowl_1796242443681.jpg',
    true,
    true,
    false,
    0,
    16
  ),
  (
    'ut-22',
    'urban-table-lubumbashi-mx6ig4yy',
    'ut-plats-gourmands',
    'Urban Chicken Bowl',
    'Urban Chicken Bowl',
    'Bol gourmand composé de poulet, riz et légumes.',
    'Wholesome chef bowl layered with seasoned chicken, steamed rice, and fresh vegetables.',
    'Poulet grillé, riz parfumé, légumes croquants de saison, avocat, sauce maison.',
    'Grilled chicken, steamed rice, seasonal fresh vegetables, avocado, house drizzle.',
    27000,
    '/src/assets/images/ut_chicken_bowl_1796243872997.jpg',
    true,
    false,
    false,
    0,
    14
  ),
  (
    'ut-23',
    'urban-table-lubumbashi-mx6ig4yy',
    'ut-plats-gourmands',
    'Grilled Beef Rice',
    'Grilled Beef Rice',
    'Riz accompagné de morceaux de bœuf grillé et de légumes.',
    'Steamed rice platter topped with savory grilled beef cuts and sautéed vegetables.',
    'Riz blanc parfumé, morceaux de bœuf grillé, poivrons et haricots sautés.',
    'Steamed rice, grilled beef pieces, sautéed bell peppers and crisp green beans.',
    32000,
    '/src/assets/images/ut_grilled_beef_rice_1796243870688.jpg',
    true,
    false,
    false,
    0,
    15
  ),

  -- 6. ACCOMPAGNEMENTS (4 produits)
  (
    'ut-24',
    'urban-table-lubumbashi-mx6ig4yy',
    'ut-accompagnements',
    'Urban French Fries',
    'Urban French Fries',
    'Frites de pommes de terre dorées et croustillantes.',
    'Crispy golden hand-cut potato fries lightly seasoned with sea salt.',
    'Pommes de terre sélectionnées, huile végétale, sel fin.',
    'Selected potatoes, golden fry oil, fine sea salt.',
    10000,
    '/src/assets/images/sd2_rosemary_fries_1794944694294.jpg',
    true,
    false,
    false,
    0,
    8
  ),
  (
    'ut-25',
    'urban-table-lubumbashi-mx6ig4yy',
    'ut-accompagnements',
    'Loaded Cheese Fries',
    'Loaded Cheese Fries',
    'Frites garnies de fromage fondu et de sauce maison.',
    'Golden fries loaded with melted cheddar cheese sauce and signature house drizzle.',
    'Frites croustillantes, fromage cheddar fondu, sauce maison Urban Table.',
    'Crispy fries, melted cheddar cheese, Urban Table house sauce.',
    16000,
    '/src/assets/images/cat_sides_1794942900967.jpg',
    true,
    false,
    false,
    0,
    10
  ),
  (
    'ut-26',
    'urban-table-lubumbashi-mx6ig4yy',
    'ut-accompagnements',
    'Onion Rings',
    'Onion Rings',
    'Rondelles d''oignons panées et croustillantes.',
    'Crispy golden battered onion rings cooked to perfection.',
    'Oignons doux, pâte croustillante dorée, sauce dip maison.',
    'Sweet onions, crisp golden batter, house dipping sauce.',
    12000,
    '/src/assets/images/sd3_onion_rings_1794944694943.jpg',
    true,
    false,
    false,
    0,
    8
  ),
  (
    'ut-27',
    'urban-table-lubumbashi-mx6ig4yy',
    'ut-accompagnements',
    'Garden Side Salad',
    'Garden Side Salad',
    'Salade fraîche composée de légumes de saison.',
    'Crisp garden salad tossed with fresh seasonal vegetables.',
    'Jeunes pousses, tomates cerises, concombres, vinaigrette légère.',
    'Crisp greens, cherry tomatoes, cucumber, light house dressing.',
    11000,
    '/src/assets/images/cat_salads_1794942901254.jpg',
    true,
    false,
    false,
    0,
    6
  ),

  -- 7. DESSERTS (4 produits)
  (
    'ut-28',
    'urban-table-lubumbashi-mx6ig4yy',
    'ut-desserts',
    'Chocolate Brownie',
    'Chocolate Brownie',
    'Brownie au chocolat servi avec une touche gourmande.',
    'Rich dark chocolate brownie served warm with an indulgent finishing touch.',
    'Chocolat noir intense, beurre, éclats de cacao, coulis gourmand.',
    'Rich dark chocolate, butter, cocoa nibs, warm sweet glaze.',
    15000,
    '/src/assets/images/cat_desserts_1794942901404.jpg',
    true,
    false,
    false,
    0,
    8
  ),
  (
    'ut-29',
    'urban-table-lubumbashi-mx6ig4yy',
    'ut-desserts',
    'Vanilla Cheesecake',
    'Vanilla Cheesecake',
    'Cheesecake crémeux à la vanille.',
    'Smooth and creamy vanilla bean cheesecake on a crisp butter biscuit base.',
    'Fromage frais onctueux, vanille bourbon, biscuit doré.',
    'Velvety cream cheese, vanilla bean, golden biscuit crust.',
    17000,
    '/src/assets/images/ds3_vanilla_cheesecake_1794944697535.jpg',
    true,
    false,
    false,
    0,
    6
  ),
  (
    'ut-30',
    'urban-table-lubumbashi-mx6ig4yy',
    'ut-desserts',
    'Caramel Waffle',
    'Caramel Waffle',
    'Gaufre dorée accompagnée de caramel.',
    'Warm golden waffle drizzled with rich velvety caramel sauce.',
    'Gaufre belge dorée, caramel fondant au beurre salé, glace vanille.',
    'Golden Belgian waffle, warm salted caramel drizzle, vanilla ice cream.',
    16000,
    '/src/assets/images/ut_caramel_waffle_1796243872946.jpg',
    true,
    false,
    false,
    0,
    9
  ),
  (
    'ut-31',
    'urban-table-lubumbashi-mx6ig4yy',
    'ut-desserts',
    'Chocolate Lava Cake',
    'Chocolate Lava Cake',
    'Gâteau au chocolat avec un cœur fondant.',
    'Warm chocolate cake with a luscious molten dark chocolate center.',
    'Gâteau moelleux au chocolat noir, cœur coulant chaud, glace vanille.',
    'Warm chocolate sponge, molten dark chocolate core, vanilla scoop.',
    18000,
    '/src/assets/images/ds4_cookie_skillet_1794944698369.jpg',
    true,
    true,
    false,
    0,
    10
  ),

  -- 8. BOISSONS (4 produits)
  (
    'ut-32',
    'urban-table-lubumbashi-mx6ig4yy',
    'ut-boissons',
    'Fresh Lemonade',
    'Fresh Lemonade',
    'Limonade fraîche préparée au citron.',
    'Refreshing house-pressed fresh lemon cooler served chilled over ice.',
    'Citron frais pressé, sirop de canne léger, eau fraîche et glace.',
    'Fresh-pressed lemon juice, light cane syrup, chilled water and ice.',
    8000,
    '/src/assets/images/dr2_blood_orange_tonic_1794944702235.jpg',
    true,
    false,
    false,
    0,
    4
  ),
  (
    'ut-33',
    'urban-table-lubumbashi-mx6ig4yy',
    'ut-boissons',
    'Tropical Juice',
    'Tropical Juice',
    'Jus de fruits aux saveurs tropicales.',
    'Vibrant chilled fruit juice bursting with refreshing tropical flavors.',
    'Ananas, mangue et fruit de la passion pressés frais.',
    'Fresh pressed pineapple, mango, and passionfruit blend.',
    10000,
    '/src/assets/images/dr3_pineapple_ginger_fizz_1794944700180.jpg',
    true,
    false,
    false,
    0,
    4
  ),
  (
    'ut-34',
    'urban-table-lubumbashi-mx6ig4yy',
    'ut-boissons',
    'Iced Tea',
    'Iced Tea',
    'Thé glacé rafraîchissant.',
    'Crisp house-brewed iced tea served cold with citrus garnish.',
    'Thé infusé à froid, citron, feuilles de menthe et glaçons.',
    'Cold-brewed tea, fresh citrus, garden mint, crystal ice.',
    7000,
    '/src/assets/images/kin4_bissap_lemongrass_1794944703126.jpg',
    true,
    false,
    false,
    0,
    4
  ),
  (
    'ut-35',
    'urban-table-lubumbashi-mx6ig4yy',
    'ut-boissons',
    'Classic Milkshake',
    'Classic Milkshake',
    'Milkshake onctueux à la vanille.',
    'Thick and creamy hand-spun classic vanilla ice cream milkshake.',
    'Crème glacée à la vanille, lait entier frais, chantilly onctueuse.',
    'Vanilla bean ice cream, fresh whole milk, whipped cream finish.',
    12000,
    '/src/assets/images/ms2_cookies_cream_shake_1794944697425.jpg',
    true,
    false,
    false,
    0,
    6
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
  where public.menu_items.restaurant_id = 'urban-table-lubumbashi-mx6ig4yy';

-- ============================================================================
-- 4. CONTRÔLES POST-ÉCRITURE AVANT VALIDATION ATOMIQUE (ROLLBACK SI ANOMALIE)
-- ============================================================================
do $$
declare
  v_ut_cats int;
  v_ut_items int;
  v_ut_distinct_imgs int;
  v_ut_hero text;
  v_roco_items_before int;
  v_roco_cats_before int;
  v_roco_updated_before timestamptz;
  v_roco_hero_before text;
  v_roco_items_after int;
  v_roco_cats_after int;
  v_roco_updated_after timestamptz;
  v_roco_hero_after text;
begin
  select count(*) into v_ut_cats
  from public.categories
  where restaurant_id = 'urban-table-lubumbashi-mx6ig4yy';

  select count(*), count(distinct image_url) into v_ut_items, v_ut_distinct_imgs
  from public.menu_items m
  where m.restaurant_id = 'urban-table-lubumbashi-mx6ig4yy'
    and exists (
      select 1 from public.categories c
      where c.id = m.category_id
        and c.restaurant_id = 'urban-table-lubumbashi-mx6ig4yy'
    );

  select hero_image into v_ut_hero
  from public.restaurants
  where id = 'urban-table-lubumbashi-mx6ig4yy';

  if v_ut_cats <> 8 or v_ut_items <> 35 or v_ut_distinct_imgs <> 35 then
    raise exception 'Contrôle Urban Table échoué (catégories=%, produits=%, photos distinctes=%). Rollback effectué.',
      v_ut_cats, v_ut_items, v_ut_distinct_imgs;
  end if;

  if coalesce(v_ut_hero, '') = '' or not public.is_safe_media_url(v_ut_hero) or v_ut_hero = any(
    select image_url from public.menu_items where restaurant_id = 'urban-table-lubumbashi-mx6ig4yy'
  ) then
    raise exception 'Photo principale Urban Table invalide ou dupliquée (%). Rollback effectué.', v_ut_hero;
  end if;

  if exists (select 1 from _rocomamas_guard) then
    select items_count, cats_count, rest_updated_at, rest_hero_image
      into v_roco_items_before, v_roco_cats_before, v_roco_updated_before, v_roco_hero_before
    from _rocomamas_guard limit 1;

    select
      (select count(*) from public.menu_items where restaurant_id = 'rocomamas-lubumbashi'),
      (select count(*) from public.categories where restaurant_id = 'rocomamas-lubumbashi' or restaurant_id is null),
      r.updated_at,
      r.hero_image
    into v_roco_items_after, v_roco_cats_after, v_roco_updated_after, v_roco_hero_after
    from public.restaurants r
    where r.id = 'rocomamas-lubumbashi';

    if v_roco_items_after <> v_roco_items_before
       or v_roco_cats_after <> v_roco_cats_before
       or v_roco_updated_after <> v_roco_updated_before
       or v_roco_hero_after is distinct from v_roco_hero_before then
      raise exception 'Sécurité RocoMamas déclenchée : modification détectée sur rocomamas-lubumbashi. Rollback effectué.';
    end if;
  end if;
end $$;

commit;

-- Vérification finale (lecture seule)
select
  r.id,
  r.name,
  r.hero_image,
  count(distinct c.id) as categories_count,
  count(distinct m.id) as items_count,
  count(distinct m.image_url) as distinct_images_count
from public.restaurants r
left join public.categories c on c.restaurant_id = r.id
left join public.menu_items m on m.restaurant_id = r.id
where r.id in ('urban-table-lubumbashi-mx6ig4yy', 'rocomamas-lubumbashi')
group by r.id, r.name, r.hero_image
order by r.name;
