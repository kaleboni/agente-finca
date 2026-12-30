import type { Rol } from '../tipos.js';

const TODOS = ['dueno', 'administrador', 'contador', 'peon'] as const;
const VEN_DINERO = ['dueno', 'administrador', 'contador'] as const;
// Anotan en la finca (pesas, movimientos, muertes, salidas y conteos de insumos). El peón solo mira (decisión de Kalid, 2026-11-26).
const OPERAN = ['dueno', 'administrador'] as const;
const ADMINISTRAN = ['dueno', 'administrador'] as const;
const DUENO = ['dueno'] as const;

const de = (roles: readonly Rol[], nombres: string[]) => Object.fromEntries(nombres.map((n) => [n, roles]));

/** Qué puestos reciben cada herramienta. Una herramienta que no esté aquí no se registra para nadie. */
export const PERMISOS: Record<string, readonly Rol[]> = {
  // Las laborales están para todos aquí, pero solo se registran si Identidad.vePlanilla (ver LABORALES).
  ...de(TODOS, ['registrar_empleado', 'editar_empleado', 'empleados', 'preparar_planilla', 'aprobar_planilla', 'anular_planilla', 'ver_planilla',
    'historial_salarial', 'registrar_vacaciones', 'estimar_liquidacion']),
  ...de(TODOS, ['ver_perfil_empresa', 'buscar_documentos', 'clasificar_documento', 'generar_documento', 'resumen_finca', 'buscar_animales', 'identificar_animal', 'ganado_por_zona', 'historial_animal', 'estado_zonas', 'resumen_pesas',
    'existencias_insumos', 'receta_mixer', 'avisos', 'lista_defunciones', 'tratamientos', 'plan_sanitario', 'revisiones', 'hallazgos',
    'medicamentos', 'animales_en_retiro', 'pronostico_venta', 'ndvi_potreros', 'calcular_tanda', 'buscar_conversaciones']),
  ...de(VEN_DINERO, ['costo_estabulado', 'resumen_gastos', 'rentabilidad', 'historial_ventas', 'referencias_precio', 'leer_factura_electronica', 'precios_subasta']),
  // Cierre de un lote vendido (kilos ganados, costo por kilo, conversión y ganancia): tiene plata.
  ...de(VEN_DINERO, ['cierre_lote']),
  ...de(OPERAN, ['mover_animales', 'registrar_pesa', 'registrar_muerte', 'registrar_salida_insumo', 'registrar_conteo_insumo',
    'registrar_tratamiento', 'configurar_medicamento', 'registrar_revision', 'atender_hallazgo']),
  ...de(ADMINISTRAN, ['crear_zona', 'configurar_peso_venta', 'configurar_aviso_insumo', 'cargar_inventario', 'registrar_compra', 'registrar_entrada_insumo', 'registrar_costo_insumo', 'cambiar_receta_mixer', 'ajustar_receta_mixer', 'registrar_tanda_mixer', 'aplicar_recetas_pendientes',
    'anular_mezcla', 'registrar_gasto', 'fijar_precio_mercado', 'registrar_referencia_precio', 'crear_lote_venta',
    'registrar_liquidacion_venta', 'editar_registro', 'eliminar_registro', 'configurar_plan_sanitario', 'anotar_nota', 'buscar_notas',
    'registrar_factura_electronica']),
  // Vender o seguir engordando: es plata, el peón no la ve.
  ...de(VEN_DINERO, ['vender_o_engordar']),
  // El perfil de la finca lo cambia solo el dueño: la base (empresas_editar) no deja a nadie más.
  ...de(DUENO, ['actualizar_perfil_empresa', 'historial_cambios', 'actividad_usuarios', 'consumo_ia', 'configurar_planilla']),
};

/** Herramientas de planilla y liquidación: las recibe quien ve planilla (Identidad.vePlanilla), sin importar el puesto. */
export const LABORALES = new Set(['registrar_empleado', 'editar_empleado', 'empleados', 'preparar_planilla', 'aprobar_planilla', 'anular_planilla', 'ver_planilla',
  'historial_salarial', 'registrar_vacaciones', 'estimar_liquidacion']);

export function puede(rol: Rol, herramienta: string): boolean {
  return PERMISOS[herramienta]?.includes(rol) ?? false;
}

/** Quién dibuja y corrige las zonas en el mapa (la base deja lo mismo: zonas se edita con administra). */
export function dibujaZonas(rol: Rol): boolean {
  return (ADMINISTRAN as readonly Rol[]).includes(rol);
}

export function veDinero(rol: Rol): boolean {
  return (VEN_DINERO as readonly Rol[]).includes(rol);
}
