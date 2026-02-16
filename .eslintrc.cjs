module.exports = {
  root: true,
  env: {
    browser: true,
    node: true,
    es2022: true
  },
  parserOptions: {
    ecmaVersion: "latest",
    sourceType: "module"
  },
  extends: ["eslint:recommended"],
  ignorePatterns: [
    "**/node_modules/**",
    "**/data/**",
    "**/postgres/**",
    "**/prometheus/**",
    "**/Icons/**",
    "**/.vscode/**"
  ],
  rules: {
    "no-unused-vars": ["warn", { "argsIgnorePattern": "^_" }],
    "no-console": "off"
  }
};
