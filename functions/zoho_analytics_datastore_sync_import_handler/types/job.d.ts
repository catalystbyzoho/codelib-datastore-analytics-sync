export interface JobRequest {
    getAllJobParams: () => Record<string, string>;
}

export interface Context extends Record<string, unknown> {
    closeWithSuccess: () => void;
    closeWithFailure: () => void;
}
