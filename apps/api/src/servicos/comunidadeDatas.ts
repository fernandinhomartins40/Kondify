import { sql, type SQL } from 'drizzle-orm';
import { FUSO, type Dia } from '@kondify/shared';

/** Meia-noite do dia em São Paulo, como instante, para comparar com colunas timestamptz. */
export const inicioDoDia = (dia: Dia): SQL =>
  sql`(${dia}::date::timestamp at time zone ${FUSO}::text)`;
