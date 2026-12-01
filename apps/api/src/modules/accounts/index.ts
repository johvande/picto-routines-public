// Public interface of the API accounts module (BE-03, ADR-0083). Other modules import from
// here only, and never import Better Auth.
import type { FastifyInstance } from 'fastify';
import { registerAccountRoutes } from './account-routes.js';
import { registerAiKeyRoutes, type AiKeyRoutesOptions } from './ai-key-routes.js';
import { aiKeyStore, type AiKeyStore, type RevealedAiKey } from './ai-keys.js';
import { createAuthService, type AuthService } from './auth-service.js';
import { createDataRights, type DataRights } from './data-rights.js';
import { createInactivityPurge, type InactivityPurge } from './inactivity.js';
import { createAuth, type AuthOptions } from './better-auth.js';
import { registerChildRoutes } from './children-routes.js';
import { childProfileStore, type ChildProfileStore } from './children.js';
import { registerOptInRoutes, type ProviderListing } from './opt-in-routes.js';
import {
  modelImprovementOptInReader,
  nonEuOptInReader,
  optInStore,
  type ModelImprovementOptInReader,
  type NonEuOptInReader,
  type OptInStore,
} from './opt-ins.js';
import type { PhotoFileStore } from './photo-files.js';
import { createPhotoService, type PhotoService } from './photo-service.js';
import { createRoutinePdfService, type RoutinePdfService } from './pdf-service.js';
import { createPdfUrlSigner } from './pdf-urls.js';
import { createPhotoUrlSigner } from './photo-urls.js';
import { photoMetadataStore } from './photos.js';
import { routinePdfStore } from './routine-pdfs.js';
import { registerAuthRoutes } from './routes.js';
import { routineVersionStore, type RoutineVersionStore } from './routine-versions.js';
import { symbolChoiceStore, type SymbolChoiceStore } from './symbol-choices.js';

export {
  LoginRequiredError,
  createFakeAuthService,
  type AuthService,
  type AuthSession,
  type AuthUser,
} from './auth-service.js';
export {
  memoryAccountsDatabase,
  type AccountsDatabase,
  type MemoryAccountsDatabase,
} from './better-auth.js';
export {
  EmailChangeError,
  changeAccountEmail,
  exportAccountAuthData,
  type AccountAuthExport,
  type AccountsStore,
  type EmailChangeErrorCode,
  type EmailChangeResult,
  type PasskeyExport,
} from './account-data.js';
export {
  DevMailbox,
  devMailboxPrintsLinks,
  type AccountDeletedMessage,
  type EmailSender,
  type InactivityWarningMessage,
  type MagicLinkMessage,
} from './email.js';
export {
  SmtpEmailSender,
  createSmtpTransport,
  type MailTransport,
  type SmtpConfig,
} from './smtp-email.js';
export { MAGIC_LINKS_PER_ADDRESS, limitMagicLinksPerAddress } from './link-limit.js';
export {
  INACTIVITY_DELETE_AFTER_DAYS,
  INACTIVITY_WARNING_DAYS,
  createInactivityPurge,
  type InactivityPurge,
  type InactivityRunResult,
} from './inactivity.js';
export {
  ACCOUNT_BASE_PATH,
  ACCOUNT_DELETE_PATH,
  ACCOUNT_EXPORT_PATH,
  FRESH_LOGIN_MAX_AGE_MS,
  registerAccountRoutes,
  registerAccountUnavailable,
  type AccountRoutesOptions,
} from './account-routes.js';
export {
  EXPORT_MAX_BYTES,
  createDataRights,
  type DataRights,
  type DataRightsDeps,
} from './data-rights.js';
export { ZIP_MAX_ENTRIES, ZipLimitError, crc32, zipStream, type ZipEntry } from './zip.js';
export {
  AccountFilesLeftError,
  deleteAccount,
  deleteAccountAuthData,
  deleteAccountMemory,
  type AccountFiles,
  type DeletedAuthData,
  type SqlClient,
  type SqlPool,
} from './repository.js';
export {
  AGE_BANDS,
  CHILD_CONSENT_WORDING_VERSION,
  CHILD_TABLES,
  CONSENT_LOCALES,
  ChildNotFoundError,
  ConsentRequiredError,
  NICKNAME_MAX_LENGTH,
  childProfileStore,
  normaliseNickname,
  parseNewChildProfile,
  requireRoutineConsent,
  type AgeBand,
  type ChildConsent,
  type ChildExport,
  type ChildProfile,
  type ChildProfileStore,
  type ConsentLocale,
  type DeletedChildData,
  type NewChildProfile,
} from './children.js';
export {
  CHILDREN_BASE_PATH,
  registerChildRoutes,
  registerChildrenUnavailable,
  ownChildGuard,
  routineConsentGuard,
  routineReadGuard,
  type ChildRoutesOptions,
} from './children-routes.js';
export {
  OPT_INS,
  OPT_IN_TABLE,
  OPT_IN_WORDING_VERSIONS,
  modelImprovementOptInReader,
  nonEuOptInReader,
  optInStore,
  parseOptInChange,
  type ModelImprovementOptInReader,
  type NonEuOptInReader,
  type OptIn,
  type OptInChange,
  type OptInRecordExport,
  type OptInRecordResult,
  type OptInState,
  type OptInStates,
  type OptInStore,
} from './opt-ins.js';
export {
  OPT_IN_REVISION_CONFLICT,
  PRIVACY_SETTINGS_PATH,
  registerOptInRoutes,
  registerPrivacySettingsUnavailable,
  type OptInRoutesOptions,
  type ProviderListing,
} from './opt-in-routes.js';
export {
  ACCOUNT_SYMBOL_DEFAULTS_TABLE,
  InvalidSymbolChoiceError,
  symbolChoiceStore,
  type AccountDefaultKey,
  type DeletedSymbolChoices,
  type StoredSymbolChoice,
  type SymbolChoiceExport,
  type SymbolChoiceKey,
  type SymbolChoiceStore,
} from './symbol-choices.js';
export {
  ROUTINE_VERSIONS_TABLE,
  RoutineExistsError,
  RoutineUnreadableError,
  routineVersionStore,
  type ChildKey,
  type RoutineDocument,
  type RoutineExport,
  type RoutineKey,
  type RoutineSummary,
  type RoutineVersionInfo,
  type RoutineVersionExport,
  type RoutineVersionStore,
} from './routine-versions.js';
export {
  PHOTO_SIDE_PX,
  inspectPhoto,
  type CheckedPhoto,
  type PhotoFormat,
  type PhotoRefusal,
} from './photo-image.js';
export {
  memoryPhotoFiles,
  photoObjectKey,
  type MemoryPhotoFiles,
  type PhotoFileStore,
} from './photo-files.js';
export {
  PHOTO_PATH,
  PHOTOS_PATH,
  registerPhotoRoutes,
  registerPhotosUnavailable,
  type PhotoRoutesOptions,
} from './photo-routes.js';
export {
  MAX_PHOTOS_PER_CHILD,
  PHOTO_MAX_BYTES,
  PhotoMissingError,
  createPhotoService,
  type PhotoService,
  type PhotoView,
  type UploadRefusal,
} from './photo-service.js';
export {
  PHOTO_FILES_PATH,
  PHOTO_URL_TTL_SECONDS,
  createPhotoUrlSigner,
  type PhotoUrlSigner,
} from './photo-urls.js';
export {
  PHOTOS_TABLE,
  photoMetadataStore,
  type NewPhotoRecord,
  type PhotoExport,
  type PhotoKey,
  type PhotoMetadataStore,
  type PhotoRecord,
} from './photos.js';
export {
  PDF_PATH,
  PDFS_PATH,
  registerPdfRoutes,
  registerPdfsUnavailable,
  type PdfRoutesOptions,
} from './pdf-routes.js';
export {
  PDF_MAX_BYTES,
  PdfTooLargeError,
  createRoutinePdfService,
  pdfObjectKey,
  type NewPdf,
  type PdfView,
  type RoutinePdfService,
} from './pdf-service.js';
export { PDF_FILES_PATH, createPdfUrlSigner, type PdfUrlSigner } from './pdf-urls.js';
export {
  ROUTINE_PDFS_TABLE,
  routinePdfStore,
  type NewRoutinePdf,
  type PdfExport,
  type PdfKey,
  type RoutinePdfRecord,
  type RoutinePdfStore,
} from './routine-pdfs.js';
export { createS3PhotoStore } from './s3-photo-store.js';
export { registerAuthUnavailable } from './routes.js';
export {
  AI_KEYS_TABLE,
  AI_KEY_PROVIDERS,
  CURRENT_AI_KEY_VERSION,
  aiKeyCipher,
  aiKeyStore,
  singleAiKeyRing,
  type AiKeyProvider,
  type AiKeyRing,
  type AiKeyStore,
  type AiKeySummary,
  type NewAiKey,
  type RevealedAiKey,
} from './ai-keys.js';
export {
  AI_SETTINGS_PATH,
  registerAiKeyRoutes,
  registerAiSettingsUnavailable,
  type AiKeyRoutesOptions,
} from './ai-key-routes.js';
export { AUTH_TABLES } from './settings.js';

export interface AccountsOptions extends AuthOptions {
  /**
   * LLM providers from the router config, listed on the privacy settings screen (S-21).
   * server.ts always passes them; tests that do not look at the list may leave it out.
   */
  providers?: readonly ProviderListing[];
  /**
   * The private bucket (BE-05): parent photos (S-26) under `photos/` and stored PDFs (S-25)
   * under `pdfs/`. Without it there are no photos and no stored PDFs.
   */
  photoFiles?: PhotoFileStore;
  /**
   * Encrypts the parents' own AI keys (PICTO_AI_KEY_SECRET, ADR-0089, H-4). server.ts always
   * passes it; when left out (tests), the login secret is used.
   */
  aiKeySecret?: string;
  /** The AI key connection test (ADR-0089); tests inject a fake. Defaults to a real call. */
  aiKeyCheck?: AiKeyRoutesOptions['check'];
}

/** Live source of a parent's own AI key for the LLM router (ADR-0089). */
export interface PersonalAiKeyReader {
  /** The decrypted key and model while a key is stored and the non-EU opt-in is on. */
  personalKey(accountId: string): Promise<RevealedAiKey | null>;
}

export interface Accounts {
  service: AuthService;
  /** Child profiles of the logged-in parent (S-20); use with routineConsentGuard. */
  children: ChildProfileStore;
  /** Privacy opt-ins (S-21). */
  optIns: OptInStore;
  /** Live opt-in (a) for the LLM router (packages/llm NonEuOptInReader). */
  nonEuOptIns: NonEuOptInReader;
  /** Live opt-in (b) for later stories; nothing uses data for model improvement yet. */
  modelImprovementOptIns: ModelImprovementOptInReader;
  /**
   * Symbol memory per child and account defaults (S-10), for createSymbolMemory in
   * packages/retrieval (SymbolChoiceStore). Callers pass the logged-in parent's account ID.
   */
  symbolChoices: SymbolChoiceStore;
  /** A parent's own AI key (ADR-0089). */
  aiKeys: AiKeyStore;
  /** For the LLM router: the parent's own key, only while the non-EU opt-in is on. */
  personalAiKeys: PersonalAiKeyReader;
  /** Every version of every routine (S-23, DM-03); for the routines module. */
  routineVersions: RoutineVersionStore;
  /**
   * Parent photos (S-26) when a private bucket is configured: the photo routes
   * (registerPhotoRoutes), the routines module's photo port and the renderer's photo reader.
   */
  photos: PhotoService | undefined;
  /**
   * Stored PDFs (S-25) when a private bucket is configured: the PDF routes
   * (registerPdfRoutes) and the routines module's export port.
   */
  pdfs: RoutinePdfService | undefined;
  /**
   * Export my data and delete account (S-33). In-process caches that hold account data (the
   * routines module's proposal store and harness caches) register their purge with
   * `dataRights.onAccountDeleted`.
   */
  dataRights: DataRights;
  /**
   * The inactivity purge (PRV-05, SEC-6): warn after 335 days without login, delete after 365.
   * Only on PostgreSQL; server.ts runs it on a timer.
   */
  inactivity: InactivityPurge | undefined;
  /** Login routes, child profile routes, privacy settings routes and the account routes. */
  registerRoutes(app: FastifyInstance): void;
}

export function createAccounts(options: AccountsOptions): Accounts {
  const auth = createAuth(options);
  const service = createAuthService(auth);
  const children = childProfileStore(options.database);
  const optIns = optInStore(options.database);
  const aiKeys = aiKeyStore(options.database, options.aiKeySecret ?? options.secret);
  const personalAiKeys: PersonalAiKeyReader = {
    // Read live on every call, like the opt-in: a removed key or a revoked opt-in holds from
    // the next call on.
    async personalKey(accountId) {
      const allowed = (await optIns.current(accountId))['non-eu-providers'].granted;
      return allowed ? aiKeys.reveal(accountId) : null;
    },
  };
  const pdfs = options.photoFiles
    ? createRoutinePdfService({
        children,
        metadata: routinePdfStore(options.database),
        files: options.photoFiles,
        signer: createPdfUrlSigner(options.secret),
        log: options.log,
      })
    : undefined;
  const photos = options.photoFiles
    ? createPhotoService({
        children,
        metadata: photoMetadataStore(options.database),
        files: options.photoFiles,
        signer: createPhotoUrlSigner(options.secret),
        // A deleted photo must not stay printed in a stored PDF (S-25, PRV-05).
        ...(pdfs ? { pdfs } : {}),
        log: options.log,
      })
    : undefined;
  // Without the private bucket there are no photo or PDF files to export or delete.
  const dataRights = createDataRights({
    database: options.database,
    photos,
    pdfs,
    aiKeys,
    emailSender: options.emailSender,
    log: options.log,
  });
  return {
    photos,
    pdfs,
    dataRights,
    inactivity:
      options.database.kind === 'postgres'
        ? createInactivityPurge({
            pool: options.database.pool,
            dataRights,
            emailSender: options.emailSender,
            publicUrl: options.publicUrl,
            log: options.log,
          })
        : undefined,
    service,
    children,
    optIns,
    aiKeys,
    personalAiKeys,
    nonEuOptIns: nonEuOptInReader(optIns),
    modelImprovementOptIns: modelImprovementOptInReader(optIns),
    symbolChoices: symbolChoiceStore(options.database),
    routineVersions: routineVersionStore(options.database),
    registerRoutes: (app) => {
      registerAuthRoutes(app, auth, service, options.publicUrl);
      registerChildRoutes(app, {
        service,
        store: children,
        publicUrl: options.publicUrl,
        photos,
        pdfs,
      });
      registerOptInRoutes(app, {
        service,
        store: optIns,
        publicUrl: options.publicUrl,
        providers: options.providers ?? [],
      });
      registerAiKeyRoutes(app, {
        service,
        store: aiKeys,
        optIns,
        publicUrl: options.publicUrl,
        ...(options.aiKeyCheck && { check: options.aiKeyCheck }),
      });
      registerAccountRoutes(app, {
        service,
        rights: dataRights,
        publicUrl: options.publicUrl,
        log: options.log,
      });
    },
  };
}
