import inertia from '@inertiajs/vite';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import laravel from 'laravel-vite-plugin';
import { defineConfig, lazyPlugins } from 'vite-plus';

export default defineConfig(({ isSsrBuild }) => ({
    lint: {
        ignorePatterns: [
            '.agents/**',
            'bootstrap/ssr/**',
            // Own checks: design/scripts/check.sh and the Rust crates' scripts/check.sh.
            'crates/**',
            'design/**',
            'docs/**',
            'evidence/**',
            'ops/**',
            'public/**',
            'scripts/**',
            'spec/**',
            'storage/**',
            'target/**',
        ],
        options: { denyWarnings: true, typeAware: true, typeCheck: true },
    },
    fmt: {
        printWidth: 120,
        tabWidth: 4,
        singleQuote: true,
        ignorePatterns: [
            '**/*.md',
            '.agents/**',
            'crates/**',
            'design/**',
            'docs/**',
            'evidence/**',
            'ops/**',
            'resources/views/**',
            'scripts/**',
            'spec/**',
        ],
    },
    plugins: lazyPlugins(() => [
        laravel({
            input: 'resources/js/app.tsx',
            refresh: ['resources/views/**'],
            detectTls: false,
        }),
        inertia(),
        react(),
        tailwindcss(),
    ]),
    ssr: isSsrBuild ? { noExternal: true } : undefined,
    server: {
        host: 'localhost',
        watch: { ignored: ['**/storage/**', '**/target/**'] },
    },
}));
