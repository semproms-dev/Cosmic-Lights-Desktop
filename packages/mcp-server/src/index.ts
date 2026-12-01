#!/usr/bin/env node
import { McpServer } from '@modelcontextprotocol/server'
import { serveStdio } from '@modelcontextprotocol/server/stdio'
import { registerTools } from './tools.js'

/** Never write logs to stdout: it is reserved for MCP JSON-RPC messages. */
serveStdio(() => {
  const server = new McpServer(
    { name: 'cosmic-lights', version: '0.1.0' },
    { capabilities: { tools: {} } },
  )
  registerTools(server)
  return server
}, {
  onerror: (error) => process.stderr.write(`[cosmic-lights-mcp] ${error.message}\n`),
})
