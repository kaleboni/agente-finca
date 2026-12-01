---
description: Vender un lote en subasta, precio mínimo, documentos (CD e IV) y liquidación.
---
1. Antes de vender, `rentabilidad` dice cuánto vale cada animal y cuánto se gana; el precio mínimo para no perder sale de la compra, los costos, el flete y la comisión.
2. `crear_lote_venta` saca los animales de la finca y estima la liquidación. Avisa cuáles van por debajo de su precio mínimo y a cuáles les falta condición (CD) o ivermectina (IV). También arma un texto para mandar por WhatsApp al comprador o al camionero.
3. Cuando llega la liquidación de la subasta, `registrar_liquidacion_venta` con el número de liquidación, la comisión real, el adelanto y los kilos y precios finales.
4. `historial_ventas` muestra los lotes y, por animal, la ganancia neta.
La comisión de subasta suele rondar el 3,5 % si no se conoce otra.

- Al vender, anote el tiquete de la subasta de venta de cada animal en `idVenta` (el arete de SENASA es el que manda).
- Después de una venta o una muerte, recuérdele a la persona **dar de baja el arete en Trazar Agro** (la plataforma de SENASA para las guías), si no lo ha hecho.
