import Knex from "./lib/knex-builder/Knex.js";
import ClientPg from "./lib/dialects/postgres/index.js";

export const knex = (config = {}) => Knex({ ...config, client: ClientPg });
