-- =============================================================================
-- Migration 013: Super Admin Website Content & Theme Management (Additive)
-- Compatible with MySQL 8.0+ / MariaDB 10.6+
-- Safe & idempotent: creates site_content_config and site_content_history
-- without modifying any existing tables or records.
--
-- Rollback strategy (only if explicitly approved):
--   DROP TABLE IF EXISTS site_content_history;
--   DROP TABLE IF EXISTS site_content_config;
-- =============================================================================

CREATE TABLE IF NOT EXISTS site_content_config (
  id TINYINT UNSIGNED NOT NULL PRIMARY KEY,
  draft_json JSON NOT NULL,
  published_json JSON NOT NULL,
  previous_published_json JSON NULL,
  updated_by BIGINT UNSIGNED NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  published_at TIMESTAMP NULL DEFAULT NULL,
  CONSTRAINT fk_site_content_updated_by
    FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS site_content_history (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  action ENUM('save_draft', 'publish', 'rollback') NOT NULL,
  actor_id BIGINT UNSIGNED NULL,
  actor_name VARCHAR(120) NOT NULL,
  theme_id VARCHAR(40) NOT NULL DEFAULT 'classic',
  summary VARCHAR(280) NOT NULL,
  snapshot_json JSON NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_site_content_history_created (created_at),
  CONSTRAINT fk_site_content_history_actor
    FOREIGN KEY (actor_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO site_content_config (id, draft_json, published_json, previous_published_json, published_at)
VALUES (
  1,
  JSON_OBJECT(
    'themeId', 'classic',
    'heroEyebrow', 'Trusted Home Services',
    'heroHeadline', 'Trusted local home services in your city.',
    'heroSubtitle', 'Book verified electricians, plumbers, cleaners, AC technicians, and monthly property care specialists with transparent upfront pricing.',
    'heroImageUrl', '/src/assets/images/hero_dibrugarh_home_1797656572749.jpg'
  ),
  JSON_OBJECT(
    'themeId', 'classic',
    'heroEyebrow', 'Trusted Home Services',
    'heroHeadline', 'Trusted local home services in your city.',
    'heroSubtitle', 'Book verified electricians, plumbers, cleaners, AC technicians, and monthly property care specialists with transparent upfront pricing.',
    'heroImageUrl', '/src/assets/images/hero_dibrugarh_home_1797656572749.jpg'
  ),
  NULL,
  CURRENT_TIMESTAMP
);
