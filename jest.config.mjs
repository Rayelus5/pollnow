/** @type {import('jest').Config} */
const config = {
    testEnvironment: "node",
    roots: ["<rootDir>/src"],
    testMatch: ["**/__test__/**/*.test.ts"],
    moduleNameMapper: {
        "^@/(.*)$": "<rootDir>/src/$1",
    },
    transform: {
        "^.+\\.tsx?$": [
            "ts-jest",
            {
                // Solo transpilar (isolatedModules): el proyecto compila con
                // module=esnext/bundler; Jest necesita CommonJS.
                tsconfig: {
                    isolatedModules: true,
                    module: "commonjs",
                    moduleResolution: "node",
                    esModuleInterop: true,
                    jsx: "react-jsx",
                },
            },
        ],
    },
};

export default config;
