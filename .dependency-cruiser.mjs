/** Who may import whom (section 4 of the brief). `pnpm boundaries` fails when something crosses. */
const INTERNAL = '^(apps|packages|services)/'

/** @type {import('dependency-cruiser').IConfiguration} */
export default {
  forbidden: [
    {
      name: 'sin-ciclos',
      comment:
        'Un ciclo de imports hace que el orden de carga importe. Los de solo tipos no cuentan.',
      severity: 'error',
      from: {},
      to: { circular: true, viaOnly: { dependencyTypesNot: ['type-only'] } },
    },
    {
      name: 'import-roto',
      severity: 'error',
      from: {},
      to: { couldNotResolve: true },
    },
    {
      name: 'contratos-no-dependen-de-nadie',
      comment: 'packages/contracts es la base: solo usa zod.',
      severity: 'error',
      from: { path: '^packages/contracts/src/' },
      to: { path: INTERNAL, pathNot: '^packages/contracts/src/' },
    },
    {
      name: 'escena-solo-conoce-contratos',
      comment: 'La escena no sabe que existen la red, la base de datos ni la web.',
      severity: 'error',
      from: { path: '^packages/scene/src/' },
      to: { path: INTERNAL, pathNot: '^packages/(scene/src|contracts/src)/' },
    },
    {
      name: 'escena-sin-red',
      severity: 'error',
      from: { path: '^packages/scene/src/' },
      to: { path: 'node_modules/(@tanstack|hono|@hono|pg|drizzle-orm|better-auth)/' },
    },
    {
      name: 'testkit-solo-conoce-contratos',
      severity: 'error',
      from: { path: '^packages/testkit/src/' },
      to: { path: INTERNAL, pathNot: '^packages/(testkit/src|contracts/src)/' },
    },
    {
      name: 'web-y-servidor-no-se-tocan',
      comment: 'Hablan por HTTP con los formatos de packages/contracts.',
      severity: 'error',
      from: { path: '^apps/([^/]+)/' },
      to: { path: '^apps/', pathNot: '^apps/$1/' },
    },
    {
      name: 'servidor-sin-escena',
      severity: 'error',
      from: { path: '^apps/server/' },
      to: { path: '^packages/scene/' },
    },
    {
      name: 'modulos-por-su-puerta',
      comment: 'De otro módulo solo se usa lo que exporta su index.ts.',
      severity: 'error',
      from: { path: '^apps/server/src/modules/([^/]+)/' },
      to: {
        path: '^apps/server/src/modules/[^/]+/',
        pathNot: ['^apps/server/src/modules/$1/', '^apps/server/src/modules/[^/]+/index\\.ts$'],
      },
    },
    {
      name: 'nucleo-sin-modulos',
      comment: 'db, events y http no conocen los módulos. Solo http/server.ts los junta.',
      severity: 'error',
      from: {
        path: '^apps/server/src/(db|events|http)/',
        pathNot: '^apps/server/src/http/server\\.ts$',
      },
      to: { path: '^apps/server/src/modules/' },
    },
    {
      name: 'base-de-datos-solo-en-db',
      comment: 'El único acceso es withOrg (ADR 006).',
      severity: 'error',
      from: { path: '^apps/server/src/', pathNot: '^apps/server/src/db/' },
      to: { path: ['node_modules/pg/', 'node_modules/drizzle-orm/node-postgres/'] },
    },
    {
      name: 'dbos-solo-en-el-worker',
      comment: 'Los flujos se escriben con src/flows, que no sabe quién los hace (ADR 003).',
      severity: 'error',
      from: { path: '^apps/server/src/', pathNot: '^apps/server/src/worker/' },
      to: { path: 'node_modules/@dbos-inc/' },
    },
    {
      name: 'cuentas-solo-para-las-cuentas',
      comment:
        'Sin empresa fijada, ese acceso lee los miembros y las invitaciones de todas. Los módulos usan withOrg.',
      severity: 'error',
      from: {
        path: '^apps/[^/]+/src/',
        pathNot: [
          '^apps/server/src/(accounts|db|modules/org)/',
          // Lo abren o se lo dan a quien le toca. No consultan nada con él.
          '^apps/server/src/(main|http/server|seed/demo-accounts)\\.ts$',
        ],
      },
      to: { path: '^apps/server/src/db/accounts\\.ts$' },
    },
    {
      name: 'empresa-de-ejemplo-fuera-del-producto',
      comment: 'Solo la usa lo que la carga en la base de datos.',
      severity: 'error',
      from: { path: '^apps/[^/]+/src/', pathNot: '^apps/server/src/seed/' },
      to: { path: '^packages/testkit/', pathNot: '^packages/testkit/src/simulated-model/' },
    },
    {
      name: 'modelo-simulado-por-un-solo-sitio',
      comment: 'Quien lo elige es el puerto de modelos, que también lo dice en pantalla.',
      severity: 'error',
      from: {
        path: '^apps/[^/]+/src/',
        pathNot: '^apps/server/src/modules/agents/model/simulated\\.ts$',
      },
      to: { path: '^packages/testkit/src/simulated-model/' },
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    // Solo lo nuestro: casi todos los paquetes viven en su `dist`, y sin verlos no hay regla que valga.
    exclude: { path: '^(apps|packages)/[^/]+/(dist|\\.turbo|\\.vitest|test-results)/' },
    tsPreCompilationDeps: 'specify',
    tsConfig: { fileName: 'tsconfig.base.json' },
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default', 'types'],
      mainFields: ['module', 'main', 'types'],
    },
  },
}
