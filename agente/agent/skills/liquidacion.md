---
description: "Liquidación laboral estimada en Costa Rica: vacaciones, aguinaldo, preaviso y cesantía según el motivo de salida."
---
Use `estimar_liquidacion` con el empleado, la fecha de salida y el motivo. Pregunte el motivo si no está claro:

- **Despido con responsabilidad patronal:** salario pendiente, vacaciones, aguinaldo proporcional, **preaviso** (art. 28) y **cesantía** (art. 29, tope de 8 años).
- **Despido justificado** (falta grave, art. 81): sin preaviso ni cesantía; sí salario pendiente, vacaciones y aguinaldo.
- **Renuncia:** igual que el despido justificado (el trabajador debería dar preaviso, no recibirlo).

Datos que ayudan: salario pendiente (días trabajados sin pagar) y vacaciones tomadas (`registrar_vacaciones`). El salario diario sale del promedio de los últimos 6 meses de planillas aprobadas; si no hay, del salario actual.

Con `guardar: true` queda registrada y se puede sacar su PDF (`generar_documento` con `pdf_liquidacion` y el id).

Siempre: **estimado, revisar con el contador o el MTSS**. No dé consejo legal sobre si un despido es justificado: eso lo decide un abogado o el MTSS.
