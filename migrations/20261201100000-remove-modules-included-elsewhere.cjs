const fs = require('fs');
const path = require('path');

/**
 * Quita del catálogo tres módulos que ya existen DENTRO de otro que se vende (decisión del dueño, 2026-12-01):
 *  - finance.bank_reconciliation y finance.cash_flow: la conciliación bancaria y el flujo de caja proyectado los construyó
 *    treasury-service (Fase 3, bloque E) bajo `finance.accounts_receivable_payable`; las rutas del gateway exigen ese módulo.
 *  - finance.financial_reports: el balance general y el estado de resultados (Fase 1.3) van con `finance.general_ledger`.
 * Seguían en `en_construccion` con precio propio: el catálogo ofrecía como «pronto» algo que el cliente ya tiene, y venderlos
 * aparte cobraría dos veces lo mismo. La landing ya los ocultaba a mano (`hiddenCodes` en presentacion).
 *
 * Nadie los podía tener activos (nunca estuvieron disponibles); aun así se limpia todo lo que los referencia, igual que en
 * `20261011100000-remove-redundant-modules.cjs`: traducciones, aristas en ambos sentidos, activaciones, carrito, perfiles y
 * descuentos acotados a ellos. Los módulos que los absorben estrenan una descripción que lo dice; el texto sale de la semilla.
 * Idempotente.
 */
const CODES = ['finance.bank_reconciliation', 'finance.cash_flow', 'finance.financial_reports'];
const ABSORBERS = ['finance.accounts_receivable_payable', 'finance.general_ledger'];
const LOCALES = ['en', 'fr'];

const seed = (name) => JSON.parse(fs.readFileSync(path.resolve(__dirname, '..', 'seed', name), 'utf8'));

module.exports = {
  async up(queryInterface) {
    const { sequelize } = queryInterface;
    const { QueryTypes } = sequelize;
    const now = new Date();

    const rows = await sequelize.query('SELECT id FROM plugins WHERE code IN (:codes)', {
      replacements: { codes: CODES },
      type: QueryTypes.SELECT,
    });
    const ids = rows.map((r) => r.id);

    if (ids.length > 0) {
      const byIds = { replacements: { ids } };
      await sequelize.query('DELETE FROM organization_cart_items WHERE plugin_id IN (:ids)', byIds);
      await sequelize.query('DELETE FROM business_profile_plugins WHERE plugin_id IN (:ids)', byIds);
      await sequelize.query('DELETE FROM plugin_translations WHERE plugin_id IN (:ids)', byIds);
      await sequelize.query('DELETE FROM plugin_dependencies WHERE plugin_id IN (:ids) OR depends_on_plugin_id IN (:ids)', byIds);
      await sequelize.query('UPDATE organization_plugins SET required_by_plugin_id = NULL WHERE required_by_plugin_id IN (:ids)', byIds);
      await sequelize.query('DELETE FROM organization_plugins WHERE plugin_id IN (:ids)', byIds);
      await sequelize.query('UPDATE plugins SET based_on_plugin_id = NULL WHERE based_on_plugin_id IN (:ids)', byIds);
      await sequelize.query('DELETE FROM plugins WHERE id IN (:ids)', byIds);
    }
    await sequelize.query('DELETE FROM discount_plugins WHERE plugin_code IN (:codes)', { replacements: { codes: CODES } });

    const modulos = seed('plugins-dependencias.json').modulos;
    const i18n = seed('plugins-i18n.json');
    for (const code of ABSORBERS) {
      const modulo = modulos.find((m) => m.id === code);
      const [plugin] = await sequelize.query('SELECT id FROM plugins WHERE code = :code', { replacements: { code }, type: QueryTypes.SELECT });
      if (!plugin || !modulo) continue;
      await sequelize.query('UPDATE plugins SET description = :description, updated_at = :now WHERE id = :id', {
        replacements: { description: modulo.description, now, id: plugin.id },
      });
      for (const locale of LOCALES) {
        const description = i18n[code]?.[locale]?.description;
        if (!description) continue;
        await sequelize.query('UPDATE plugin_translations SET description = :description WHERE plugin_id = :id AND locale = :locale', {
          replacements: { description, id: plugin.id, locale },
        });
      }
    }
  },

  // Volver a vender estos módulos aparte es una decisión de producto, no un deshacer: no se restauran filas.
  async down() {},
};
