-- 运维工单系统 | MySQL 8.4 | 仅供空库首次导入，遇错请停止。
SET NAMES utf8mb4;
CREATE DATABASE IF NOT EXISTS workorder CHARACTER SET utf8mb4;
USE workorder;

CREATE TABLE app_meta (id TINYINT PRIMARY KEY, seq BIGINT UNSIGNED NOT NULL, revision BIGINT UNSIGNED NOT NULL) ENGINE=InnoDB;

CREATE TABLE users (
        position_id BIGINT UNSIGNED AUTO_INCREMENT UNIQUE,
        id VARCHAR(128) COLLATE utf8mb4_bin PRIMARY KEY,
        payload JSON NOT NULL,
        `username` VARCHAR(255) GENERATED ALWAYS AS (payload->>'$.username') STORED,
`role` VARCHAR(255) GENERATED ALWAYS AS (payload->>'$.role') STORED,
`name` VARCHAR(255) GENERATED ALWAYS AS (payload->>'$.name') STORED,
`openid` VARCHAR(255) GENERATED ALWAYS AS (payload->>'$.openid') STORED,
`companyId` VARCHAR(255) GENERATED ALWAYS AS (payload->>'$.companyId') STORED,
UNIQUE INDEX (`username`),
INDEX (`role`),
INDEX (`name`),
UNIQUE INDEX (`openid`),
INDEX (`companyId`)
      ) ENGINE=InnoDB COLLATE=utf8mb4_bin;

CREATE TABLE companies (
        position_id BIGINT UNSIGNED AUTO_INCREMENT UNIQUE,
        id VARCHAR(128) COLLATE utf8mb4_bin PRIMARY KEY,
        payload JSON NOT NULL,
        `name` VARCHAR(255) GENERATED ALWAYS AS (payload->>'$.name') STORED,
INDEX (`name`)
      ) ENGINE=InnoDB COLLATE=utf8mb4_bin;

CREATE TABLE categories (
        position_id BIGINT UNSIGNED AUTO_INCREMENT UNIQUE,
        id VARCHAR(128) COLLATE utf8mb4_bin PRIMARY KEY,
        payload JSON NOT NULL,
        `name` VARCHAR(255) GENERATED ALWAYS AS (payload->>'$.name') STORED,
INDEX (`name`)
      ) ENGINE=InnoDB COLLATE=utf8mb4_bin;

CREATE TABLE addresses (
        position_id BIGINT UNSIGNED AUTO_INCREMENT UNIQUE,
        id VARCHAR(128) COLLATE utf8mb4_bin PRIMARY KEY,
        payload JSON NOT NULL,
        `userId` VARCHAR(255) GENERATED ALWAYS AS (payload->>'$.userId') STORED,
`schoolName` VARCHAR(255) GENERATED ALWAYS AS (payload->>'$.schoolName') STORED,
INDEX (`userId`),
INDEX (`schoolName`)
      ) ENGINE=InnoDB COLLATE=utf8mb4_bin;

CREATE TABLE tickets (
        position_id BIGINT UNSIGNED AUTO_INCREMENT UNIQUE,
        id VARCHAR(128) COLLATE utf8mb4_bin PRIMARY KEY,
        payload JSON NOT NULL,
        `code` VARCHAR(255) GENERATED ALWAYS AS (payload->>'$.code') STORED,
`status` VARCHAR(255) GENERATED ALWAYS AS (payload->>'$.status') STORED,
`category` VARCHAR(255) GENERATED ALWAYS AS (payload->>'$.category') STORED,
`reporterId` VARCHAR(255) GENERATED ALWAYS AS (payload->>'$.reporterId') STORED,
`companyId` VARCHAR(255) GENERATED ALWAYS AS (payload->>'$.companyId') STORED,
`createdAt` VARCHAR(255) GENERATED ALWAYS AS (payload->>'$.createdAt') STORED,
UNIQUE INDEX (`code`),
INDEX (`status`),
INDEX (`category`),
INDEX (`reporterId`),
INDEX (`companyId`),
INDEX (`createdAt`)
      ) ENGINE=InnoDB COLLATE=utf8mb4_bin;

SET @old_mode = @@SESSION.sql_mode;
SET SESSION sql_mode = 'STRICT_ALL_TABLES,NO_BACKSLASH_ESCAPES';
START TRANSACTION;
INSERT INTO app_meta (id, seq, revision) VALUES (1, 1000, 0);

INSERT INTO users (id, payload) VALUES
  ('u-teacher-1', '{"id":"u-teacher-1","username":"teacher","password":"f134522aae3db857c842ac4ec7affecef65acecf900a25ecb06b11de78ac092a","role":"teacher","name":"王老师","org":"区实验小学","phone":"13800000001","createdAt":"2026-12-15T14:40:54.799Z"}'),
  ('u-teacher-2', '{"id":"u-teacher-2","username":"li","password":"f134522aae3db857c842ac4ec7affecef65acecf900a25ecb06b11de78ac092a","role":"teacher","name":"李老师","org":"区第二中学","phone":"13800000002","createdAt":"2026-12-15T14:40:54.800Z"}'),
  ('u-center-1', '{"id":"u-center-1","username":"center","password":"f134522aae3db857c842ac4ec7affecef65acecf900a25ecb06b11de78ac092a","role":"center","name":"教研中心-陈老师","org":"区教研中心","phone":"13800000003","createdAt":"2026-12-15T14:40:54.800Z"}'),
  ('u-company-1', '{"id":"u-company-1","username":"company","password":"f134522aae3db857c842ac4ec7affecef65acecf900a25ecb06b11de78ac092a","role":"company","name":"运维张工","org":"启明运维公司","companyId":"c-1","phone":"13800000004","createdAt":"2026-12-15T14:40:54.800Z"}'),
  ('u-admin-1', '{"id":"u-admin-1","username":"admin","password":"f134522aae3db857c842ac4ec7affecef65acecf900a25ecb06b11de78ac092a","role":"admin","name":"系统管理员","org":"区教研中心","phone":"13800000006","createdAt":"2026-12-15T14:40:54.800Z"}');

INSERT INTO companies (id, payload) VALUES
  ('c-1', '{"id":"c-1","name":"启明运维公司","contact":"张工","phone":"13800000004"}'),
  ('c-2', '{"id":"c-2","name":"恒信技术服务","contact":"刘经理","phone":"13800000005"}');

INSERT INTO categories (id, payload) VALUES
  ('cat-mxot730w-lz761', '{"enabled":true,"id":"cat-mxot730w-lz761","name":"电脑/网络","createdAt":"2026-12-15T14:40:54.800Z"}'),
  ('cat-mxot730w-2f39k', '{"enabled":true,"id":"cat-mxot730w-2f39k","name":"投影/多媒体","createdAt":"2026-12-15T14:40:54.800Z"}'),
  ('cat-mxot730w-5idxb', '{"enabled":true,"id":"cat-mxot730w-5idxb","name":"水电照明","createdAt":"2026-12-15T14:40:54.800Z"}'),
  ('cat-mxot730w-chxgy', '{"enabled":true,"id":"cat-mxot730w-chxgy","name":"桌椅门窗","createdAt":"2026-12-15T14:40:54.800Z"}'),
  ('cat-mxot730w-qzson', '{"enabled":true,"id":"cat-mxot730w-qzson","name":"空调","createdAt":"2026-12-15T14:40:54.800Z"}'),
  ('cat-mxot730w-zbglr', '{"enabled":true,"id":"cat-mxot730w-zbglr","name":"安防监控","createdAt":"2026-12-15T14:40:54.800Z"}'),
  ('cat-mxot730w-uyqz6', '{"enabled":true,"id":"cat-mxot730w-uyqz6","name":"其他","createdAt":"2026-12-15T14:40:54.800Z"}');
COMMIT;
SET SESSION sql_mode = @old_mode;
