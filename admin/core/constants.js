export const TYPES = [
  'INT', 'BIGINT', 'SMALLINT', 'TINYINT', 'MEDIUMINT',
  'VARCHAR', 'CHAR', 'TEXT', 'MEDIUMTEXT', 'LONGTEXT',
  'DECIMAL', 'FLOAT', 'DOUBLE', 'BOOLEAN',
  'DATE', 'DATETIME', 'TIMESTAMP', 'TIME', 'YEAR',
  'JSON', 'ENUM', 'SET', 'BLOB', 'MEDIUMBLOB', 'LONGBLOB', 'BINARY', 'VARBINARY',
];

export const LENGTH_DEFAULTS = {
  VARCHAR: '255',
  CHAR: '32',
  DECIMAL: '10,2',
  TINYINT: '1',
  ENUM: "'a','b'",
  SET: "'a','b'",
  BINARY: '16',
  VARBINARY: '255',
};

export const PRIV_LIST = [
  'SELECT', 'INSERT', 'UPDATE', 'DELETE', 'CREATE', 'DROP', 'ALTER', 'INDEX',
  'REFERENCES', 'CREATE VIEW', 'SHOW VIEW', 'TRIGGER', 'EXECUTE',
  'LOCK TABLES', 'CREATE TEMPORARY TABLES', 'CREATE ROUTINE', 'ALTER ROUTINE', 'EVENT',
];

export const TABLE_PRIVS = [
  'SELECT', 'INSERT', 'UPDATE', 'DELETE', 'CREATE', 'DROP', 'ALTER',
  'INDEX', 'REFERENCES', 'TRIGGER', 'CREATE VIEW', 'SHOW VIEW',
];

export const KEYWORDS = [
  'SELECT', 'FROM', 'WHERE', 'ORDER BY', 'GROUP BY', 'HAVING', 'LIMIT', 'OFFSET',
  'INSERT INTO', 'VALUES', 'ON DUPLICATE KEY UPDATE', 'UPDATE', 'SET', 'DELETE FROM',
  'CREATE TABLE', 'ALTER TABLE', 'DROP TABLE', 'CREATE DATABASE', 'CREATE VIEW',
  'JOIN', 'LEFT JOIN', 'RIGHT JOIN', 'INNER JOIN', 'ON', 'AND', 'OR', 'NOT',
  'NULL', 'IS NULL', 'IS NOT NULL', 'LIKE', 'IN', 'BETWEEN', 'REGEXP', 'DISTINCT',
  'COUNT', 'SUM', 'AVG', 'MIN', 'MAX', 'AS', 'UNION', 'EXPLAIN', 'ANALYZE',
  'SHOW TABLES', 'SHOW DATABASES', 'SHOW CREATE TABLE', 'SHOW VARIABLES', 'SHOW GLOBAL STATUS',
  'DESCRIBE', 'TRUNCATE TABLE', 'CASE', 'WHEN', 'THEN', 'ELSE', 'END', 'ASC', 'DESC',
  'CONCAT', 'NOW', 'IFNULL', 'COALESCE', 'DATE_FORMAT', 'JSON_EXTRACT',
];

export const SQL_FUNCS = [
  { name: '', label: '', args: 0 },
  { name: 'NOW', label: 'NOW()', args: 0 },
  { name: 'CURDATE', label: 'CURDATE()', args: 0 },
  { name: 'CURRENT_TIME', label: 'CURRENT_TIME()', args: 0 },
  { name: 'UUID', label: 'UUID()', args: 0 },
  { name: 'UNIX_TIMESTAMP', label: 'UNIX_TIMESTAMP()', args: 0 },
  { name: 'MD5', label: 'MD5(val)', args: 1 },
  { name: 'SHA1', label: 'SHA1(val)', args: 1 },
  { name: 'SHA2', label: 'SHA2(val, 256)', args: 256 },
  { name: 'PASSWORD', label: 'PASSWORD(val)', args: 1 },
  { name: 'UPPER', label: 'UPPER(val)', args: 1 },
  { name: 'LOWER', label: 'LOWER(val)', args: 1 },
  { name: 'TRIM', label: 'TRIM(val)', args: 1 },
  { name: 'HEX', label: 'HEX(val)', args: 1 },
  { name: 'UNHEX', label: 'UNHEX(val)', args: 1 },
  { name: 'FROM_UNIXTIME', label: 'FROM_UNIXTIME(val)', args: 1 },
];

export const FILTER_OPS = [
  'LIKE %...%', '=', '!=', '>', '<', '>=', '<=',
  'LIKE', 'NOT LIKE', 'IN (...)', 'IS NULL', 'IS NOT NULL', 'REGEXP',
];

export const TYPE_RE = /^[A-Za-z]+(\s*\([^)]*\))?(\s+(UNSIGNED|SIGNED|ZEROFILL|BINARY))*$/i;
