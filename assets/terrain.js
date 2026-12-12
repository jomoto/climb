// Adapt OpenFreeMap's Positron layers to the shaded outdoor palette used by CragMaps.
export function terrainStyle(_, style) {
    const fills = {
        water: '#83b6b7', park: '#b7c9a0', landcover_wood: '#82a582',
        landcover_grass: '#bdc892', landcover_sand: '#e4b88e',
        landcover_ice: '#edf2e9', landuse_residential: '#dfd3be', building: '#c9b99f',
    };
    const layers = style.layers.filter(layer => layer.id !== 'natural_earth');
    for (const layer of layers) {
        const { id, type, layout } = layer;
        const paint = layer.paint ??= {};
        if (type === 'background') paint['background-color'] = '#efe2c8';
        if (type === 'fill' && fills[id]) paint['fill-color'] = fills[id];
        if (type === 'line' && id.startsWith('boundary')) {
            paint['line-color'] = '#806f59';
            paint['line-opacity'] = id === 'boundary_2' ? 0.45 : 0.28;
        }
        if (type === 'symbol' && layout?.['text-field']) {
            // Positron's road shields compare the length of a route number.
            if (id.includes('shield') && layer.filter) {
                layer.filter = ['all', ['has', 'ref_length'], layer.filter];
                continue;
            }
            layout['text-transform'] = 'lowercase';
            const water = id.startsWith('water');
            paint['text-color'] = water ? '#265960' : '#233f35';
            paint['text-halo-color'] = water ? '#c4e4ddd4' : '#fff9e6e6';
            paint['text-halo-width'] = 1.25;
        }
    }

    // Fade the global relief into local hillshading when zooming into a climb.
    const land = layers.findIndex(layer => layer.type === 'fill');
    if (style.sources.ne2_shaded && land !== -1) {
        layers.splice(land, 0, {
            id: 'world-relief', type: 'raster', source: 'ne2_shaded', maxzoom: 7,
            paint: {
                'raster-saturation': -0.26, 'raster-contrast': 0.12,
                'raster-opacity': ['interpolate', ['linear'], ['zoom'], 0, 0.6, 5, 0.52, 7, 0],
            },
        });
    }
    style.sources.elevation = {
        type: 'raster-dem', encoding: 'terrarium', tileSize: 512, maxzoom: 13,
        tiles: ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'],
        attribution: '<a href="https://github.com/tilezen/joerd/blob/master/docs/attribution.md" target="_blank" rel="noopener">Mapzen terrain</a>',
    };
    const roads = layers.findIndex(layer => layer.type === 'line');
    layers.splice(roads, 0, {
        id: 'hillshade', type: 'hillshade', source: 'elevation', minzoom: 5,
        paint: {
            'hillshade-illumination-anchor': 'map', 'hillshade-illumination-direction': 315,
            'hillshade-shadow-color': '#344f47', 'hillshade-accent-color': '#795638',
            'hillshade-highlight-color': '#fff5d8',
            'hillshade-exaggeration': ['interpolate', ['linear'], ['zoom'], 5, 0, 7, 0.52, 11, 0.39, 15, 0.24],
        },
    });
    return { ...style, layers };
}
