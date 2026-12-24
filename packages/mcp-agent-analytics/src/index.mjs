export {
  CLIENT_FAMILIES,
  FUNNEL_STAGES,
  classifyClient,
  classifyFunnelStage,
  computeSessionHash,
  dailySalt,
  extractAttribution,
  extractProtocolVersion,
  channelFor,
  findClientInfo,
  hasPaymentSignal,
  isQaRequest,
  headerValue,
} from "./classifier.mjs";

export { createAnalytics, MetricsStore, metricsFromRecords, parseJsonl, VERSION } from "./middleware.mjs";
export { renderReport } from "./report.mjs";
