/** Error que se le muestra al usuario tal cual (en español). */
export class ErrorFinca extends Error {
  override name = 'ErrorFinca';
}

/** Token ausente, inválido o vencido (HTTP 401). */
export class ErrorToken extends Error {
  override name = 'ErrorToken';
}

/** El usuario no tiene acceso a esa finca (HTTP 403). */
export class ErrorAcceso extends Error {
  override name = 'ErrorAcceso';
}
