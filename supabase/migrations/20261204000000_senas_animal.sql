-- Señas particulares de cada animal (mancha en la frente, orejas rojas, le falta un dedo...),
-- para encontrarlo por cómo se ve cuando nadie se acuerda del arete.
alter table animales add column senas text check (length(senas) <= 300);
