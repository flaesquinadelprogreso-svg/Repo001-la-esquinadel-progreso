// Interpreta la hoja de inventario (matriz de filas) sin depender del orden de las columnas.
// Un valor `undefined` significa "celda vacía o columna ausente": el servidor conserva lo que ya exista.

export const normalizar = (texto) => String(texto ?? '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/\s+/g, ' ').trim();

const limpiarTexto = (valor) => String(valor ?? '').replace(/\s+/g, ' ').trim();

const MILES_CON_PUNTO = /^-?\d{1,3}(\.\d{3})+(,\d+)?$/; // 1.200 | 1.200,5
const MILES_CON_COMA = /^-?\d{1,3}(,\d{3})+(\.\d+)?$/;  // 1,200 | 1,200.5

export const parseNumero = (valor) => {
    if (typeof valor === 'number') return Number.isFinite(valor) ? valor : undefined;
    let texto = String(valor ?? '').replace(/[$\s]/g, '').replace(/cop/i, '');
    if (!texto) return undefined;
    if (MILES_CON_PUNTO.test(texto)) texto = texto.replace(/\./g, '').replace(',', '.');
    else if (MILES_CON_COMA.test(texto)) texto = texto.replace(/,/g, '');
    else texto = texto.replace(',', '.');
    const numero = Number(texto);
    return Number.isFinite(numero) ? numero : undefined;
};

const parseEntero = (valor) => {
    const numero = parseNumero(valor);
    return numero === undefined ? undefined : Math.round(numero);
};

const PARECE_BODEGA = /bodega|vitrina|estanter|mostrador|sede|almacen/;

const detectarColumnas = (encabezados, ubicaciones) => {
    const nombres = encabezados.map(normalizar);
    const buscar = (...pruebas) => {
        for (const prueba of pruebas) {
            const indice = nombres.findIndex(n => n && prueba(n));
            if (indice !== -1) return indice;
        }
        return -1;
    };

    const columnas = {
        codigo: buscar(n => n === 'codigo', n => n.includes('codigo') || n.includes('sku')),
        nombre: buscar(n => n === 'nombre' || n === 'producto', n => n.includes('nombre') || n.includes('producto'), n => n.includes('desc')),
        categoria: buscar(n => n.includes('categoria'), n => n.includes('familia') || n.includes('linea')),
        costo: buscar(n => n.includes('costo'), n => n.includes('compra')),
        precio: buscar(
            n => n.includes('precio') && n.includes('venta'),
            n => n.includes('pvp'),
            n => n.includes('precio') && !/compra|costo|mayor/.test(n)
        ),
        stockMinimo: buscar(n => n.includes('minimo')),
    };

    const usadas = new Set(Object.values(columnas));
    const bodegas = [];
    encabezados.forEach((encabezado, indice) => {
        const nombre = nombres[indice];
        if (!nombre || usadas.has(indice) || /total|fecha/.test(nombre)) return;
        // El Excel exportado por el sistema usa "Stock <bodega>" o "Stock en <bodega>"
        const sinPrefijo = limpiarTexto(encabezado).replace(/^stock (en )?/i, '');
        const existente = ubicaciones.find(u => [nombre, normalizar(sinPrefijo)].includes(normalizar(u.nombre)));
        if (existente || PARECE_BODEGA.test(nombre)) {
            bodegas.push({ indice, nombre: existente?.nombre || sinPrefijo, ubicacionId: existente?.id });
        }
    });

    columnas.stock = bodegas.length > 0 ? -1 : buscar(
        n => n.includes('cantidad'),
        n => (n.includes('stock') || n === 'cant') && !n.includes('minimo')
    );
    return { columnas, bodegas };
};

export const leerInventario = (filas, ubicaciones = []) => {
    const { columnas, bodegas } = detectarColumnas(Array.from(filas[0] || [], c => c ?? ''), ubicaciones);

    const faltantes = [];
    if (columnas.codigo === -1) faltantes.push('Código');
    if (columnas.nombre === -1) faltantes.push('Producto o Nombre');
    if (columnas.precio === -1) faltantes.push('Precio Venta');
    if (columnas.stock === -1 && bodegas.length === 0) faltantes.push('Cantidad o columnas de bodega');

    const productos = [];
    const omitidas = [];
    if (faltantes.length > 0) return { productos, bodegas, omitidas, faltantes };

    const celda = (fila, indice) => (indice === -1 ? undefined : fila[indice]);
    const filaPorCodigo = new Map();

    filas.slice(1).forEach((fila, i) => {
        const numeroFila = i + 2;
        const codigo = limpiarTexto(fila[columnas.codigo]);
        const nombre = limpiarTexto(fila[columnas.nombre]);
        if (!codigo && !nombre) return;
        if (!codigo || !nombre) {
            omitidas.push(`Fila ${numeroFila}: falta ${codigo ? 'el nombre' : 'el código'}`);
            return;
        }
        if (filaPorCodigo.has(codigo)) {
            omitidas.push(`Fila ${numeroFila}: código ${codigo} repetido (ya está en la fila ${filaPorCodigo.get(codigo)})`);
            return;
        }
        filaPorCodigo.set(codigo, numeroFila);

        productos.push({
            codigo,
            nombre,
            categoria: limpiarTexto(celda(fila, columnas.categoria)) || undefined,
            precio: parseEntero(celda(fila, columnas.precio)),
            // Costo 0 = fórmula sobre un precio vacío: no debe borrar un costo ya registrado
            costo: parseEntero(celda(fila, columnas.costo)) || undefined,
            stockMinimo: parseEntero(celda(fila, columnas.stockMinimo)),
            stock: parseNumero(celda(fila, columnas.stock)),
            stocks: bodegas
                .map(b => ({ bodega: b.nombre, stock: parseNumero(fila[b.indice]) }))
                .filter(s => s.stock !== undefined),
        });
    });

    return { productos, bodegas, omitidas, faltantes };
};
