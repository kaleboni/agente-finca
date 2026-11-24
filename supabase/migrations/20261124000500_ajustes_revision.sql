-- Ajustes de la revisión del plan 1.

-- Un día anulado a propósito ("ese día no se dio") queda marcado para que ni aplicar ni recalcular lo rehagan.
alter table mezclas add column anulada boolean not null default false;
update mezclas set anulada = true where cabezas = 0;
