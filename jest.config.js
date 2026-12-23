/** @type {import('jest').Config} */
module.exports = {
  testEnvironment: 'node',
  roots: ['<rootDir>/tests'],
  testMatch: ['**/*.test.ts'],
  setupFiles: ['<rootDir>/tests/setup.ts'],
  moduleFileExtensions: ['ts', 'js', 'json', 'node'],
  moduleNameMapper: {
    '^#env$': '<rootDir>/src/configs/env.ts',
    '^#database/(.*)$': '<rootDir>/src/database/$1',
    '^#errors/(.*)$': '<rootDir>/src/errors/$1',
    '^#middlewares/(.*)$': '<rootDir>/src/middlewares/$1',
    '^#health/(.*)$': '<rootDir>/src/modules/health/health.$1',
    '^#auth/(.*)$': '<rootDir>/src/modules/auth/auth.$1',
    '^#companies/(.*)$': '<rootDir>/src/modules/companies/companies.$1',
    '^#invitations/(.*)$': '<rootDir>/src/modules/invitations/invitations.$1',
    '^#utils/(.*)$': '<rootDir>/src/utils/$1',
    '^#types/(.*)$': '<rootDir>/src/types/$1',
    '^#constants/(.*)$': '<rootDir>/src/constants/$1',
    '^(\\.{1,2}/.*)\\.js$': '$1',
  },
  transform: {
    '^.+\\.ts$': [
      'ts-jest',
      {
        tsconfig: '<rootDir>/tsconfig.test.json',
        diagnostics: false,
      },
    ],
  },
  testEnvironmentOptions: {
    customExportConditions: ['development', 'node'],
  },
  clearMocks: true,
  testTimeout: 30000,
};
