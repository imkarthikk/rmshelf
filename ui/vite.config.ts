import { defineConfig} from 'vite'
import react from '@vitejs/plugin-react-swc'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  css: {
    preprocessorOptions: {
      scss: {
        api: "modern-compiler",
        silenceDeprecations: [
          "mixed-decls",
          "color-functions",
          "global-builtin",
          "import",
        ],
      },
    },
  },
  server: {
	open: false,
	port: 5173,
    proxy: {
      "/ui/api": {
		target: process.env.API_TARGET || "http://localhost:3100",
		changeOrigin: true
	  }
    },
  },
});
