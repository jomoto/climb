// Optional labels for the archive, grouped by place and keyed by the filename in
// photos.csv (without .jpg). Unlisted uploads still appear on the map and in search.
const places = [
    ['Yosemite, California', 'United States', [
        'bridalveil_falls_east', 'hetchhetchy', 'hetch_hetchy', 'oz', 'conness',
        'el_cap_spire', 'gram_traverse', 'half_dome', 'harding_slot', 'hochimihn',
        'lost_arrow_spire', 'on_the_lamb', 'salathe', 'salathe_headwall', 'separate_reality',
        'snake_dike', 'the_nose', 'beyond_lunacy', 'north_dome', 'perfect_vision',
        'riding-on-the-wind', 'wall_of_ages', 'watkins',
        'el-cap-from-middle', 'gaia-middle-cathedral', 'grand-canyon-of-tuolumne',
        'harding-route-conness', 'liberty-cap', 'yosemite-falls',
    ]],
    ['Sierra Nevada, California', 'United States', [
        'courtright_reservoir', 'angle_wings', 'astro_gil', 'big_time', 'bubbs_creek',
        'calaveras_dome', 'castle_rock_spire', 'east_arete_summit', 'hamilton_bivy',
        'hamilton_dome', 'panther_peak', 'sequoia', 'shuteye_ridge', 'spring_lake',
        'sword_stone', 'tallac', 'tehipite', 'the_fin', 'the_needles', 'thin_ice',
        'tokopah', 'watchtower', 'whitney', 'whitney_massif', 'edge-of-time-arete',
        'hulk', 'money_shot', 'patterson', 'saber_ridge', 'undisclosed', 'iridescent-lake',
        'iridescent-wall', 'juggernaut', 'miter-basin', 'moro-rock',
    ]],
    ['Bay Area, California', 'United States', ['golden_gate', 'mickeys_beach', 'the_bay']],
    ['Joshua Tree, California', 'United States', ['jtree']],
    ['Northern California', 'United States', ['trinity_alps']],
    ['North Cascades, Washington', 'United States', [
        'newhalem', 'washington_pass', 'liberty_bell', 'supercave', 'mazama',
    ]],
    ['Cascades, Washington', 'United States', ['colchuck', 'prusik_peak', 'upper_index_wall']],
    ['Smith Rock, Oregon', 'United States', ['karate_crack', 'smith_rocks']],
    ['Sedona, Arizona', 'United States', [
        'psychotropic_flautist', 'crimp_on_crimp', 'fay_buttress', 'fay_canyon', 'flight_path',
        'mormon_canyon', 'mt_florida', 'sedona', 'so_revival', 'southern_revival', 'the_teapot',
        'upper_mount_wilson', 'waterfall', 'courthouse',
    ]],
    ['Cochise Stronghold, Arizona', 'United States', ['rockfellow', 'cochise', 'sheep_shead', 'stronghold']],
    ['Arizona', 'United States', ['totem_proto', 'the_dry']],
    ['Red Rock, Nevada', 'United States', [
        'epinephrine', 'cloud_tower', 'pine_creek', 'rainbow_wall', 'windy_peak', 'mars_attacks',
    ]],
    ['Nevada', 'United States', ['charleston', 'verdi', 'wild_granites']],
    ['Indian Creek, Utah', 'United States', ['battle_of_the_bulge', 'indian_creek', 'layaway_plan', 'scarface', 'south_sixshooter']],
    ['Castle Valley, Utah', 'United States', ['castle_valley', 'castleton']],
    ['Zion, Utah', 'United States', ['monkeyfinger']],
    ['Utah', 'United States', ['alta', 'snow_canyon_aftershockheic', 'the_diamond', 'zion', 'chuckwalla', 'underworld', 'maple-canyon']],
    ['City of Rocks, Idaho', 'United States', ['breadloaves', 'city-of-rocks', 'city_of_rocks', 'morning-glory-spire']],
    ['Castle Rocks, Idaho', 'United States', ['city_of_rocks_1']],
    ['Idaho', 'United States', ['elephants_perch', 'perch', 'the_fins']],
    ['Wyoming', 'United States', ['devils_tower', 'jaded_lady', 'mount_hooker', 'mt_hooker']],
    ['British Columbia', 'Canada', ['mighty_mouse', 'mouses_tooth', 'squamish']],
    ['Nuevo León', 'Mexico', ['potrero_chico', 'la-ola-el-potrero-chico']],
    ['Caribbean', 'Dominican Republic', ['dominican_republic']],
    ['Patagonia', 'Argentina', ['rubio-y-azul', 'fitz', 'fitz_roy', 'frey']],
    ['Patagonia', 'Chile', ['cochamo', 'cochamo_2', 'el_cumbre', 'el_monstruo', 'torres_del_paine', 'valle_cochamo']],
    ['Paklenica', 'Croatia', ['anica_kuk', 'paklenica', 'pitch_100']],
    ['Dalmatia', 'Croatia', ['hvar']],
    ['Catalonia', 'Spain', ['vilanova_de_meià']],
    ['Alps', 'Switzerland', ['wenden', 'wendenstock', 'wendenstock_1', 'promontoire-des-dorees', 'salbitschijen-westridge', 'val-de-bagnes', 'matterhorn']],
    ['Dolomites', 'Italy', ['sella-pass', 'tofana-di-rozes']],
    ['Chamonix', 'France', ['chamonix', 'aiguille-sans-nom']],
    ['Southern France', 'France', [
        'crete-des-vernis,-verdon-gorge', 'face-ouest,-buoux', "fissure-d'ailefroide",
        'grande-face,-ceuse', 'la-carelle', 'l’idéal-chimérique,-st-leger',
    ]],
    ['Eastern Cape', 'South Africa', ['coffee-bay']],
    ['Middle East', 'Jordan', ['jordan', 'jordania']],
    ['Middle East', 'Oman', ['oman', 'oman_1']],
    ['Hokkaido', 'Japan', ['asahidake', 'kiroro', 'kiroro_bc']],
    ['Yunnan', 'China', ['liming', 'liming-1']],
    ['Southern Thailand', 'Thailand', ['krabi']],
];

export const photoPlaces = new Map(places.flatMap(([area, country, files]) =>
    files.map(file => [file + '.jpg', { area, country }])
));
