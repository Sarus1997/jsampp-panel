import { extraViews } from './extra.js';
import { serverViews } from './server.js';
import { sqlViews } from './sql.js';
import { databaseViews } from './database.js';
import { tableViews } from './table.js';

export const views = {
  ...extraViews,
  ...serverViews,
  ...sqlViews,
  ...databaseViews,
  ...tableViews,
};