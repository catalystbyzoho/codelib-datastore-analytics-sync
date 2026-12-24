export interface SignalsDelivery extends Record<string, unknown> {
    events: Array<DataStoreEvent>;
}

export interface DataStoreEvent {
    data: DataStoreRow;
    event_config: {
        api_name: string;
    };
}

export interface DataStoreRow extends Record<string, unknown> {
    ROWID: string;
    table_details: {
        table_name: string;
    };
}
