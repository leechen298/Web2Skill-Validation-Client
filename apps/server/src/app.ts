import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express, { type ErrorRequestHandler, type RequestHandler } from "express";
import multer from "multer";
import { z, type ZodType } from "zod";
import {
  ApiErrorCodeSchema,
  ConditionalMetadataResponseSchema,
  DepartmentOptionsQuerySchema,
  DepartmentOptionsResponseSchema,
  PageMetadataResponseSchema,
  PageViewSchema,
  ProcurementCreateResponseSchema,
  ProcurementRequestSchema,
  ProcurementValidationResponseSchema,
  ProcurementPolicyQuerySchema,
  PurchaseTypeOptionsQuerySchema,
  PurchaseTypeOptionsResponseSchema,
  ServiceCityQuerySchema,
  ServiceCityResponseSchema,
  SupplierDetailResponseSchema,
  SupplierListResponseSchema,
  SupplierQuerySchema,
  UploadResponseSchema,
  type ApiErrorCode,
  type ProcurementRequest
} from "../../../packages/contracts/src/index.js";
import { getProcurementPolicies, getWorkbenchProfile } from "./catalog.js";
import { getServiceCities } from "./locations.js";
import {
  getDepartmentOptionSetId,
  getDepartmentOptions,
  getPolicyRequestId,
  getPurchaseTypeOptionSetId,
  getPurchaseTypeOptions,
  isDepartmentAllowed,
  isPurchaseTypeAllowed
} from "./procurement-options.js";
import { findSupplier, querySuppliers } from "./suppliers.js";

const JsonLimitBytes = 262_144;
const UploadLimitBytes = 262_144;
const allowedMediaTypes = new Set(["text/plain", "application/pdf", "image/png"]);
const defaultStaticRoot = fileURLToPath(new URL("../../../../web", import.meta.url));
const repositoryPathPattern = /^\/(?:@fs(?:\/|$)|apps(?:\/|$)|docs(?:\/|$)|node_modules(?:\/|$)|packages(?:\/|$)|src(?:\/|$)|tests(?:\/|$)|validation(?:\/|$)|\.git(?:\/|$))/i;

export interface CreateAppOptions {
  staticRoot?: string;
}

function stableDigest(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function sendError(response: express.Response, status: number, code: ApiErrorCode): void {
  response.status(status).json({ error: { code: ApiErrorCodeSchema.parse(code) } });
}

function sendContract<T>(response: express.Response, schema: ZodType<T>, value: unknown, status = 200): void {
  response.status(status).json(schema.parse(value));
}

function parseOrReject<T>(
  schema: ZodType<T>,
  value: unknown,
  response: express.Response
): T | undefined {
  const result = schema.safeParse(value);
  if (!result.success) {
    sendError(response, 400, "INVALID_REQUEST");
    return undefined;
  }
  return result.data;
}

function acceptsProcurementRequest(payload: ProcurementRequest): boolean {
  const [minimum, maximum] = payload.sections.scenarioRequirements.permittedLeadTime;
  const optionQuery = {
    scenario: payload.scenario,
    purchaseType: payload.purchaseType,
    purchaseTypeOptionSetId: payload.selectionContext.purchaseTypeOptionSetId
  };
  return minimum <= maximum
    && payload.estimatedAmount > 0
    && isPurchaseTypeAllowed(optionQuery)
    && payload.selectionContext.departmentOptionSetId === getDepartmentOptionSetId(optionQuery)
    && isDepartmentAllowed(optionQuery, payload.departmentCode)
    && payload.selectionContext.policyRequestId === getPolicyRequestId({
      view: "form",
      scenario: payload.scenario,
      purchaseType: payload.purchaseType,
      departmentCode: payload.departmentCode
    });
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: UploadLimitBytes, files: 1, fields: 0 },
  fileFilter: (_request, file, callback) => {
    if (!allowedMediaTypes.has(file.mimetype)) {
      callback(Object.assign(new Error("media type rejected"), { publicCode: "UNSUPPORTED_MEDIA_TYPE" }));
      return;
    }
    callback(null, true);
  }
});

const uploadSingle: RequestHandler = upload.single("file");

export function createApp(options: CreateAppOptions = {}): express.Express {
  const app = express();
  const createdReceipts = new Set<string>();
  app.disable("x-powered-by");
  app.use(express.json({ limit: JsonLimitBytes, strict: true }));

  const healthHandler: RequestHandler = (_request, response) => {
    response.json({ status: "ok", service: "procurement-workbench", version: "2026-07" });
  };
  app.get("/health", healthHandler);
  app.get("/api/health", healthHandler);

  app.get("/api/workbench/context", (request, response) => {
    const query = parseOrReject(z.strictObject({ view: PageViewSchema }), request.query, response);
    if (!query) return;
    sendContract(response, PageMetadataResponseSchema, {
      requestId: `ctx_${query.view}_202607`,
      view: query.view,
      profile: getWorkbenchProfile(query.view)
    });
  });

  app.get("/api/procurement/policies", (request, response) => {
    const query = parseOrReject(ProcurementPolicyQuerySchema, request.query, response);
    if (!query) return;
    const optionQuery = {
      scenario: query.scenario,
      purchaseType: query.purchaseType,
      purchaseTypeOptionSetId: query.purchaseTypeOptionSetId
    };
    if (
      !isPurchaseTypeAllowed(optionQuery)
      || query.view === "form" && (
        query.departmentOptionSetId !== getDepartmentOptionSetId(optionQuery)
        || !isDepartmentAllowed(optionQuery, query.departmentCode ?? "")
      )
    ) {
      sendError(response, 400, "INVALID_REQUEST");
      return;
    }
    sendContract(response, ConditionalMetadataResponseSchema, {
      requestId: getPolicyRequestId(query),
      view: query.view,
      scenario: query.scenario,
      purchaseType: query.purchaseType,
      policies: getProcurementPolicies(query)
    });
  });

  app.get("/api/procurement/options/purchase-types", (request, response) => {
    const query = parseOrReject(PurchaseTypeOptionsQuerySchema, request.query, response);
    if (!query) return;
    sendContract(response, PurchaseTypeOptionsResponseSchema, {
      requestId: `opt_purchase_types_${query.scenario}_202607`,
      optionSetId: getPurchaseTypeOptionSetId(query.scenario),
      scenario: query.scenario,
      options: getPurchaseTypeOptions(query.scenario)
    });
  });

  app.get("/api/procurement/options/departments", (request, response) => {
    const query = parseOrReject(DepartmentOptionsQuerySchema, request.query, response);
    if (!query) return;
    if (!isPurchaseTypeAllowed(query)) {
      sendError(response, 400, "INVALID_REQUEST");
      return;
    }
    sendContract(response, DepartmentOptionsResponseSchema, {
      requestId: `opt_departments_${query.scenario}_${query.purchaseType}_202607`,
      optionSetId: getDepartmentOptionSetId(query),
      scenario: query.scenario,
      purchaseType: query.purchaseType,
      options: getDepartmentOptions(query)
    });
  });

  app.get("/api/service-locations/cities", (request, response) => {
    const query = parseOrReject(ServiceCityQuerySchema, request.query, response);
    if (!query) return;
    sendContract(response, ServiceCityResponseSchema, {
      requestId: `loc_${query.province}_202607`,
      optionSetId: `cityset_${query.province}_202607`,
      province: query.province,
      cities: getServiceCities(query.province)
    });
  });

  app.get("/api/suppliers", (request, response) => {
    const query = parseOrReject(SupplierQuerySchema, request.query, response);
    if (!query) return;
    if (
      (query.scenario !== undefined || query.purchaseType !== undefined) && (
        query.scenario === undefined
        || query.purchaseType === undefined
        || query.purchaseTypeOptionSetId !== getPurchaseTypeOptionSetId(query.scenario)
        || query.policyRequestId !== getPolicyRequestId({ view: "table", scenario: query.scenario, purchaseType: query.purchaseType })
      )
      || (query.serviceProvince !== undefined || query.serviceCity !== undefined) && (
        query.serviceProvince === undefined
        || query.serviceCity === undefined
        || query.serviceCityOptionSetId !== `cityset_${query.serviceProvince}_202607`
        || !getServiceCities(query.serviceProvince).some((city) => city.value === query.serviceCity)
      )
    ) {
      sendError(response, 400, "INVALID_REQUEST");
      return;
    }
    sendContract(response, SupplierListResponseSchema, querySuppliers(query));
  });

  app.get("/api/suppliers/:id", (request, response) => {
    const params = parseOrReject(
      z.strictObject({ id: z.string().regex(/^SUP-\d{3}$/) }),
      request.params,
      response
    );
    if (!params) return;
    const supplier = findSupplier(params.id);
    if (!supplier) {
      sendError(response, 404, "NOT_FOUND");
      return;
    }
    sendContract(response, SupplierDetailResponseSchema, { supplier });
  });

  app.post("/api/procurement-requests/validate", (request, response) => {
    const payload = parseOrReject(ProcurementRequestSchema, request.body, response);
    if (!payload) return;
    if (!acceptsProcurementRequest(payload)) {
      sendError(response, 422, "VALIDATION_FAILED");
      return;
    }
    const digest = stableDigest(payload);
    sendContract(response, ProcurementValidationResponseSchema, {
      valid: true,
      checkId: `chk_${digest.slice(0, 16)}`,
      result: "ACCEPTABLE"
    });
  });

  app.post("/api/procurement-requests", (request, response) => {
    const payload = parseOrReject(ProcurementRequestSchema, request.body, response);
    if (!payload) return;
    if (!acceptsProcurementRequest(payload)) {
      sendError(response, 422, "VALIDATION_FAILED");
      return;
    }
    const digest = stableDigest(payload);
    const validationCheckId = request.get("x-validation-check-id");
    if (validationCheckId !== `chk_${digest.slice(0, 16)}`) {
      sendError(response, 422, "VALIDATION_FAILED");
      return;
    }
    const receiptId = `PR-${digest.slice(0, 12).toUpperCase()}`;
    if (createdReceipts.has(receiptId)) {
      sendError(response, 409, "CONFLICT");
      return;
    }
    createdReceipts.add(receiptId);
    sendContract(response, ProcurementCreateResponseSchema, {
      receiptId,
      status: "CREATED",
      createdAt: "2026-07-15T00:00:00.000Z"
    }, 201);
  });

  app.post("/api/uploads", uploadSingle, (request, response) => {
    if (!request.file || request.file.size === 0) {
      sendError(response, 400, "INVALID_REQUEST");
      return;
    }
    const fileName = path.basename(request.file.originalname);
    if (fileName.length === 0 || fileName.length > 120) {
      sendError(response, 400, "INVALID_REQUEST");
      return;
    }
    const digest = createHash("sha256")
      .update(request.file.buffer)
      .update("\0")
      .update(fileName)
      .digest("hex");
    sendContract(response, UploadResponseSchema, {
      token: `upl_${digest.slice(0, 16)}`,
      fileName,
      mediaType: request.file.mimetype,
      size: request.file.size,
      status: "READY"
    }, 201);
  });

  const staticRoot = options.staticRoot ?? defaultStaticRoot;
  const entryFile = path.join(staticRoot, "index.html");
  app.get(repositoryPathPattern, (_request, response) => {
    sendError(response, 404, "NOT_FOUND");
  });
  if (existsSync(entryFile)) {
    app.use(express.static(staticRoot, {
      dotfiles: "deny",
      fallthrough: true,
      index: false,
      redirect: false
    }));
    app.get(/^(?!\/api(?:\/|$)).*/, (_request, response) => {
      response.sendFile(entryFile);
    });
  }

  app.use((_request, response) => {
    sendError(response, 404, "NOT_FOUND");
  });

  const errorHandler: ErrorRequestHandler = (error: unknown, _request, response, _next) => {
    if (error instanceof multer.MulterError) {
      sendError(response, error.code === "LIMIT_FILE_SIZE" ? 413 : 400, error.code === "LIMIT_FILE_SIZE" ? "FILE_TOO_LARGE" : "INVALID_REQUEST");
      return;
    }
    if (typeof error === "object" && error !== null && "publicCode" in error) {
      const code = ApiErrorCodeSchema.safeParse(error.publicCode);
      sendError(response, 415, code.success ? code.data : "INTERNAL_ERROR");
      return;
    }
    if (typeof error === "object" && error !== null && "type" in error && error.type === "entity.too.large") {
      sendError(response, 413, "FILE_TOO_LARGE");
      return;
    }
    if (error instanceof SyntaxError) {
      sendError(response, 400, "INVALID_REQUEST");
      return;
    }
    sendError(response, 500, "INTERNAL_ERROR");
  };
  app.use(errorHandler);

  return app;
}
