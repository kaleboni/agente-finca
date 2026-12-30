/** Los tipos de documento, dichos como en la finca. */
export const TIPOS: Record<string, string> = {
  factura_compra: 'Factura de compra', factura_insumo: 'Factura de insumo', factura_gasto: 'Factura de gasto', liquidacion_venta: 'Liquidación de venta',
  guia: 'Guía', planilla: 'Planilla', liquidacion_laboral: 'Liquidación laboral', reporte: 'Reporte', foto: 'Foto', otro: 'Otro',
};

export const tamano = (b: number) => (b < 1024 * 1024 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1024 / 1024).toFixed(1).replace('.', ',')} MB`);
