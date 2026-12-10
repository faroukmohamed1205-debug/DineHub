class RefundInput(Input):
    amountPiastres: Annotated[StrictInt, Field(ge=1, le=MAX_MONEY)]
    reason: Annotated[str, Field(min_length=1, max_length=280)] | None = None
