---
description: "Planilla de Costa Rica: registrar empleados, preparar la planilla del periodo con totales, aprobarla y sacar su PDF o Excel."
---
Solo la manejan el dueño, el contador o el administrador con permiso; si a alguien no le aparecen las herramientas, no tiene permiso: dígalo sin dar montos.

1. **Empleados:** `registrar_empleado` con nombre, puesto, salario (diario o mensual), frecuencia (semanal, quincenal o mensual), fecha de ingreso y si cotiza a la CCSS y tiene póliza del INS. Si queda bajo el salario mínimo, la herramienta lo avisa: pregunte si es medio tiempo.
2. **Al cierre del periodo** pida los totales por empleado (no hay control diario): días trabajados, horas extra, feriados trabajados, otros ingresos y rebajos. Una pregunta por empleado, o una foto de la hoja donde los anotan (siga la guía de documentos para leerla).
3. `preparar_planilla` calcula todo con las tasas vigentes al cierre (CCSS obrero y patronal, INS): usted no suma ni calcula. Muestre la tabla y pida confirmar.
4. `aprobar_planilla` la cierra: ya no se cambia (si hay error, `anular_planilla` y prepararla de nuevo). Lo aprobado arma el historial salarial.
5. Para el contador o para pagar: `generar_documento` con `pdf_planilla` o `excel_planilla` y el id de la planilla.

Conceptos: horas extra a 1,5 (la hora es el salario diario entre 8); feriado trabajado = un día más de pago; rebajo obrero y cargas patronales de la CCSS según la tabla vigente.

Siempre diga que es **un estimado: revisar con el contador o el MTSS**.
