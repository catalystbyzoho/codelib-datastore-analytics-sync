export interface EventDetails {
    getRawData: () => Record<string, unknown>;
}

export interface Context {
    closeWithSuccess: () => void;
    closeWithFailure: () => void;
}
