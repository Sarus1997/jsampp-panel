import { lang } from './i18n.js';
import { S, currentTable, hashFor, go } from './state.js';
import { t } from './i18n.js';

export const navHooks = {
  route: async () => { },
  renderMain: () => { },
  renderSide: () => { },
  renderTopbar: () => { },
};

export function tabsFor() {
  const L = (th, en) => (lang() === 'en' ? en : th);
  if (S.table) {
    const isView = currentTable()?.type === 'view';
    const all = [
      ['browse', t('tab_browse')], ['structure', t('tab_structure')], ['sql', t('tab_sql')],
      ['t_search', L('ค้นหา', 'Search')], ['insert', t('tab_insert')], ['export', t('tab_export')],
      ['import', t('tab_import')], ['t_priv', L('สิทธิ์', 'Privileges')], ['ops', t('tab_ops')],
      ['t_track', L('ติดตาม', 'Tracking')], ['t_trig', 'Triggers'],
    ];
    return isView ? all.filter(([id]) => !['insert', 'import', 't_trig'].includes(id)) : all;
  }
  if (S.db) {
    return [
      ['tables', t('tab_tables')],
      ['sql', t('tab_sql')],
      ['qbe', t('tab_qbe')],
      ['search', t('tab_search')],
      ['er', t('tab_er')],
      ['objects', t('tab_objects')],
      ['create', t('tab_create')],
      ['db_ops', t('tab_db_ops')],
      ['io', t('tab_io')],
    ];
  }
  return [
    ['databases', t('tab_databases')], ['sql', t('tab_sql')], ['status', t('tab_status')], ['users', t('tab_users')],
    ['s_export', L('ส่งออก', 'Export')], ['s_import', L('นำเข้า', 'Import')], ['s_settings', L('ตั้งค่า', 'Settings')],
    ['s_replication', 'Replication'], ['s_variables', 'Variables'], ['s_charsets', 'Charsets'], ['s_engines', 'Engines'],
    ['s_plugins', 'Plugins'], ['monitor', t('tab_monitor')], ['process', t('tab_process')], ['server', t('tab_server')],
  ];
}

export function goTab(db, table, tab) {
  if (hashFor(db, table) === location.hash) {
    S.tab = tab;
    navHooks.renderMain();
  } else {
    S.pendingTab = tab;
    go(db, table);
  }
}

export const route = () => navHooks.route();
export const renderMain = () => navHooks.renderMain();
export const renderSide = () => navHooks.renderSide();
export const renderTopbar = () => navHooks.renderTopbar();