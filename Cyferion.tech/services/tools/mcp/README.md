# MCP tooling placeholders

- `azure/`: Azure tooling notes
- `microsoft-entra/`: Microsoft Entra ID tooling notes
- `google/`: Google tooling notes
- `discord/`: Discord tooling notes
- `openai-terra/`: Terra chatbot integration requirements

These folders contain documentation only. The API implements email/password authentication; Google/Microsoft/Discord OAuth and MFA are not implemented. There is no MCP server wiring or production OpenAI integration in this directory.

The current application API is `Cyferion.tech/services/BACKEND-JS`, and its frontend is `Cyferion.tech/services/frontend-react`. The old `projects/cyferion/*` paths are obsolete. See the [Terra integration requirements](../../../../docs/terra-integration.md) before adding a chatbot service.
