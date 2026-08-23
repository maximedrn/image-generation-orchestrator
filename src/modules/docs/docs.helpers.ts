import { HttpPathSeparator } from "@app/core/http/http.constants";
import {
  DocsMediaType,
  DocsResponse,
  DocsSchemaName,
  DocsStatus,
  OpenApiDefinitionPath,
  OpenApiRefKey,
  OpenApiTarget,
} from "@app/modules/docs/docs.constants";
import type {
  OpenApiContent,
  OpenApiReference,
  OpenApiResponse,
  OpenApiSchema,
} from "@app/modules/docs/docs.types";
import { JSONSchema, type SchemaAST } from "effect";

/**
 * Shared JSON Schema definitions Effect factors out while generating.
 *
 * Filled as a side effect of every `componentSchema` call, then published
 * alongside the named schemas so the `$ref`s they emit resolve.
 */
const definitions: Record<string, JSONSchema.JsonSchema7> = {};

/**
 * Converts one Effect Schema into a component schema.
 *
 * @param {SchemaAST.AST} ast - Abstract syntax tree of the schema.
 * @returns {JSONSchema.JsonSchema7} Schema targeting the OpenAPI dialect.
 */
const componentSchema = (ast: SchemaAST.AST): JSONSchema.JsonSchema7 =>
  JSONSchema.fromAST(ast, {
    definitionPath: OpenApiDefinitionPath,
    definitions,
    target: OpenApiTarget,
  });

/**
 * References one published component schema.
 *
 * @param {string} name - Component schema name.
 * @returns {OpenApiReference} Reference usable as a schema.
 */
const reference = (name: string): OpenApiReference => ({
  [OpenApiRefKey]: `${OpenApiDefinitionPath}${name}`,
});

/**
 * Builds a JSON body carrying one published schema.
 *
 * @param {string} name - Component schema name.
 * @returns {OpenApiContent} Single-media-type content.
 */
const jsonContent = (name: string): OpenApiContent => ({
  [DocsMediaType.json]: { schema: reference(name) },
});

/**
 * Builds a JSON response carrying one published schema.
 *
 * @param {string} description - Response description.
 * @param {string} name - Component schema name.
 * @returns {OpenApiResponse} Documented response.
 */
const jsonResponse = (description: string, name: string): OpenApiResponse => ({
  content: jsonContent(name),
  description,
});

/**
 * Builds an error response, which always carries the uniform error body.
 *
 * @param {string} description - Condition producing this status.
 * @returns {OpenApiResponse} Documented error response.
 */
const errorResponse = (description: string): OpenApiResponse =>
  jsonResponse(description, DocsSchemaName.error);

/**
 * Joins path segments into an absolute OpenAPI path.
 *
 * Built from the same segments the controllers register, so a renamed route
 * cannot be documented under its former path.
 *
 * @param {readonly string[]} segments - Ordered path segments.
 * @returns {string} Absolute path.
 */
const path = (...segments: readonly string[]): string =>
  `${HttpPathSeparator}${segments.join(HttpPathSeparator)}`;

/**
 * Wraps a parameter name in the OpenAPI path template syntax.
 *
 * @param {string} name - Parameter name as registered by the controller.
 * @returns {string} Templated segment.
 */
const templated = (name: string): string => `{${name}}`;

/** Responses every authenticated operation can return. */
const ProtectedResponses = {
  [DocsStatus.tooManyRequests]: errorResponse(DocsResponse.tooManyRequests),
  [DocsStatus.unauthorized]: errorResponse(DocsResponse.unauthorized),
} as const;

/** Raw image payload exchanged by the upload and result routes. */
const BinarySchema: OpenApiSchema = { format: "binary", type: "string" };

export {
  BinarySchema,
  componentSchema,
  definitions,
  errorResponse,
  jsonContent,
  jsonResponse,
  ProtectedResponses,
  path,
  reference,
  templated,
};
