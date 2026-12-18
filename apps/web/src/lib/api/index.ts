import { datasetWorkersApi } from "./dataset-workers";
import { datasetsApi } from "./datasets";
import { systemApi } from "./system";
import { trainingApi } from "./training";

export type * from "./types";
export {
  API_UNAUTHORIZED_EVENT,
  ApiError,
  getApiAuthToken,
  getApiBaseUrl,
  resolveApiUrl,
  setApiAuthToken,
  setApiBaseUrl,
} from "./client";

export const api = {
  ...systemApi,
  ...datasetsApi,
  ...datasetWorkersApi,
  ...trainingApi,
};
