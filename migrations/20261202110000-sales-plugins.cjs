const crypto = require('crypto');

/**
 * Ventas completas (fase 4 del plan ERP, `sales-service`; ficha `servicios/sales-service.md` de la bóveda). Decisión del dueño del
 * 2026-12-01: tres módulos que se compran sueltos.
 *
 *   1. `crm.quotes` (Cotizaciones, la fila ya existe) deja de depender de `crm.leads_pipeline`: ese módulo no existe y con la arista
 *      nadie podría activarlo nunca (el mismo caso que `projects.resource_allocation` con `hr.employees`). Estrena descripción con lo
 *      que hace de verdad (versiones, vencimiento, mismo cálculo que la factura).
 *   2. `sales.orders` (Pedidos y despachos) y `sales.price_lists` (Listas de precios y descuentos), nuevos.
 *
 * Los tres nacen o siguen en `en_construccion`: no se activan hasta que el dueño los pruebe con datos reales. Para publicar las
 * cotizaciones (entregable 1):
 *     UPDATE plugins SET build_status = 'disponible' WHERE code = 'crm.quotes';
 * Precios de los nuevos (9,99 y 4,99) PROVISIONALES: los decide el dueño; no se pisa uno ya fijado a mano.
 *
 * Como las altas de Proyectos y de los anexos del SRI, lleva sus datos dentro y no lee la semilla (`seed/*.json`), que se edita a mano
 * en otros frentes; la semilla se actualizó a la par para las bases nuevas. Idempotente: se puede correr dos veces.
 */
const CATEGORY = 'Ventas y CRM';
const LOCALES = ['en', 'fr'];

const QUOTES = {
  code: 'crm.quotes',
  removeDependsOn: 'crm.leads_pipeline',
  es: {
    description:
      'Prepara cotizaciones formales con los productos y precios de tu catálogo, calculadas igual que la factura (IVA incluido o no). ' +
      'Cada cotización tiene validez, se marca enviada, aceptada o rechazada, vence sola y se puede revisar en una versión nueva sin perder la anterior.',
  },
  en: {
    description:
      'Prepare formal quotes with the products and prices in your catalog, calculated exactly like the invoice (tax included or not). ' +
      'Each quote has a validity date, is marked sent, accepted or rejected, expires on its own and can be revised as a new version without losing the previous one.',
  },
  fr: {
    description:
      'Préparez des devis formels avec les produits et les prix de votre catalogue, calculés exactement comme la facture (TVA incluse ou non). ' +
      'Chaque devis a une date de validité, est marqué envoyé, accepté ou refusé, expire tout seul et peut être révisé dans une nouvelle version sans perdre la précédente.',
  },
};

const NEW_PLUGINS = [
  {
    code: 'sales.orders',
    priceCents: 999,
    dependsOn: ['finance.electronic_invoicing', 'inventory.warehouses'],
    es: {
      name: 'Pedidos y despachos',
      description:
        'Registra los pedidos de tus clientes (desde una cotización o directos), aparta el stock al confirmarlos, controla el límite de crédito, ' +
        'despacha por partes con guía de remisión del SRI y factura lo despachado sin volver a digitar nada.',
    },
    en: {
      name: 'Sales orders and deliveries',
      description:
        'Record your customers\' orders (from a quote or directly), reserve stock when you confirm them, enforce the credit limit, ' +
        'deliver in parts with an SRI delivery guide and invoice what was delivered without retyping anything.',
    },
    fr: {
      name: 'Commandes et livraisons',
      description:
        'Enregistrez les commandes de vos clients (depuis un devis ou directement), réservez le stock à la confirmation, contrôlez la limite de crédit, ' +
        'livrez en plusieurs fois avec le bon de livraison du SRI et facturez ce qui a été livré sans rien ressaisir.',
    },
  },
  {
    code: 'sales.price_lists',
    priceCents: 499,
    dependsOn: [],
    es: {
      name: 'Listas de precios y descuentos',
      description:
        'Define listas de precios por cliente o por tipo de cliente, precios por cantidad y el descuento máximo que puede dar cada vendedor; ' +
        'se aplican solas en cotizaciones y pedidos.',
    },
    en: {
      name: 'Price lists and discounts',
      description:
        'Define price lists per customer or customer type, quantity price breaks and the maximum discount each salesperson can give; ' +
        'they apply automatically to quotes and orders.',
    },
    fr: {
      name: 'Listes de prix et remises',
      description:
        'Définissez des listes de prix par client ou type de client, des prix par quantité et la remise maximale que chaque vendeur peut accorder ; ' +
        'elles s\'appliquent seules aux devis et aux commandes.',
    },
  },
];

const fs = require('fs');
const path = require('path');
const seed = (name) => JSON.parse(fs.readFileSync(path.resolve(__dirname, '..', 'seed', name), 'utf8'));

module.exports = {
  async up(queryInterface) {
    const { sequelize } = queryInterface;
    const { QueryTypes } = sequelize;
    const now = new Date();
    const idOf = async (code) => {
      const [row] = await sequelize.query('SELECT id, is_core FROM plugins WHERE code = :code', { replacements: { code }, type: QueryTypes.SELECT });
      return row ?? null;
    };

    // 1. Cotizaciones: sin la arista imposible y con su descripción real.
    const quotes = await idOf(QUOTES.code);
    if (quotes) {
      const leads = await idOf(QUOTES.removeDependsOn);
      if (leads) {
        await sequelize.query('DELETE FROM plugin_dependencies WHERE plugin_id = :pluginId AND depends_on_plugin_id = :depId', {
          replacements: { pluginId: quotes.id, depId: leads.id },
        });
      }
      await sequelize.query('UPDATE plugins SET description = :description, updated_at = :now WHERE id = :id', {
        replacements: { description: QUOTES.es.description, now, id: quotes.id },
      });
      for (const locale of LOCALES) {
        await sequelize.query(
          'UPDATE plugin_translations SET description = :description, updated_at = :now WHERE plugin_id = :pluginId AND locale = :locale',
          { replacements: { description: QUOTES[locale].description, now, pluginId: quotes.id, locale } },
        );
      }
    }

    // 2. Pedidos y despachos; listas de precios.
    const categories = seed('plugins-i18n.json')._meta?.categorias?.[CATEGORY] ?? {};
    for (const plugin of NEW_PLUGINS) {
      let pluginId = (await idOf(plugin.code))?.id;
      if (!pluginId) {
        pluginId = crypto.randomUUID();
        await queryInterface.bulkInsert('plugins', [
          {
            id: pluginId,
            code: plugin.code,
            name: plugin.es.name,
            category: CATEGORY,
            description: plugin.es.description,
            image_url: null,
            build_status: 'en_construccion',
            price_cents: plugin.priceCents,
            currency: 'USD',
            is_active: true,
            is_core: false,
            created_for_organization_id: null,
            based_on_plugin_id: null,
            created_at: now,
            updated_at: now,
          },
        ]);
      }
      // Los módulos incluidos (is_core) no son aristas: se dan con la cuenta, no se activan.
      for (const code of plugin.dependsOn) {
        const dep = await idOf(code);
        if (!dep || dep.is_core) continue;
        await sequelize.query(
          'INSERT IGNORE INTO plugin_dependencies (plugin_id, depends_on_plugin_id, auto_activate) VALUES (:pluginId, :depId, 1)',
          { replacements: { pluginId, depId: dep.id } },
        );
      }
      for (const locale of LOCALES) {
        const tr = plugin[locale];
        await sequelize.query(
          `INSERT IGNORE INTO plugin_translations (plugin_id, locale, name, category, description, created_at, updated_at)
           VALUES (:pluginId, :locale, :name, :category, :description, :now, :now)`,
          { replacements: { pluginId, locale, name: tr.name, category: categories[locale] ?? CATEGORY, description: tr.description, now } },
        );
      }
    }
  },

  // Quitar los módulos nuevos (nadie puede tenerlos activos: nacen en construcción). La arista de cotizaciones no se restaura: era imposible.
  async down(queryInterface) {
    const { sequelize } = queryInterface;
    const { QueryTypes } = sequelize;
    const codes = NEW_PLUGINS.map((p) => p.code);
    const rows = await sequelize.query('SELECT id FROM plugins WHERE code IN (:codes)', { replacements: { codes }, type: QueryTypes.SELECT });
    const ids = rows.map((r) => r.id);
    if (ids.length === 0) return;
    const byIds = { replacements: { ids } };
    await sequelize.query('DELETE FROM business_profile_plugins WHERE plugin_id IN (:ids)', byIds);
    await sequelize.query('DELETE FROM organization_cart_items WHERE plugin_id IN (:ids)', byIds);
    await sequelize.query('DELETE FROM plugin_translations WHERE plugin_id IN (:ids)', byIds);
    await sequelize.query('DELETE FROM plugin_dependencies WHERE plugin_id IN (:ids) OR depends_on_plugin_id IN (:ids)', byIds);
    await sequelize.query('UPDATE organization_plugins SET required_by_plugin_id = NULL WHERE required_by_plugin_id IN (:ids)', byIds);
    await sequelize.query('DELETE FROM organization_plugins WHERE plugin_id IN (:ids)', byIds);
    await sequelize.query('DELETE FROM plugins WHERE id IN (:ids)', byIds);
    await sequelize.query('DELETE FROM discount_plugins WHERE plugin_code IN (:codes)', { replacements: { codes } });
  },
};
