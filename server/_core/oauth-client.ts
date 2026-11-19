import { AXIOS_TIMEOUT_MS } from "@shared/const";
import axios, { type AxiosInstance } from "axios";
import { ENV } from "./env";
import {
  type ExchangeTokenRequest,
  type ExchangeTokenResponse,
  type GetUserInfoResponse,
} from "./types/manusTypes";

const EXCHANGE_TOKEN_PATH = "/webdev.v1.WebDevAuthPublicService/ExchangeToken";

const GET_USER_INFO_PATH = "/webdev.v1.WebDevAuthPublicService/GetUserInfo";

export const GET_USER_INFO_WITH_JWT_PATH =
  "/webdev.v1.WebDevAuthPublicService/GetUserInfoWithJwt";

export class OAuthService {
  constructor(private readonly client: AxiosInstance) {}

  async getTokenByCode(
    code: string,
    state: string
  ): Promise<ExchangeTokenResponse> {
    const payload: ExchangeTokenRequest = {
      clientId: ENV.appId,
      grantType: "authorization_code",
      code,
      redirectUri: this.decodeState(state),
    };
    return (
      await this.client.post<ExchangeTokenResponse>(
        EXCHANGE_TOKEN_PATH,
        payload
      )
    ).data;
  }

  async getUserInfoByToken(
    token: ExchangeTokenResponse
  ): Promise<GetUserInfoResponse> {
    return (
      await this.client.post<GetUserInfoResponse>(GET_USER_INFO_PATH, {
        accessToken: token.accessToken,
      })
    ).data;
  }

  private decodeState(state: string): string {
    try {
      const decoded = Buffer.from(state, "base64").toString("utf8");
      const parsed = JSON.parse(decoded) as { redirectUri?: unknown };
      return typeof parsed.redirectUri === "string"
        ? parsed.redirectUri
        : decoded;
    } catch {
      return "";
    }
  }
}

export const createOAuthHttpClient = (): AxiosInstance =>
  axios.create({
    baseURL: ENV.oAuthServerUrl,
    timeout: AXIOS_TIMEOUT_MS,
  });
