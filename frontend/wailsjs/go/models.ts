export namespace main {
	export class CaptureResult {
	    boardId: string;
	    kind: string;
	    message: string;

	    static createFrom(source: any = {}) {
	        return new CaptureResult(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.boardId = source["boardId"];
	        this.kind = source["kind"];
	        this.message = source["message"];
	    }
	}


	export class LinkPreview {
	    url: string;
	    title: string;
	    description: string;
	    image: string;
	    favicon: string;
	    fetchedAt: string;

	    static createFrom(source: any = {}) {
	        return new LinkPreview(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.url = source["url"];
	        this.title = source["title"];
	        this.description = source["description"];
	        this.image = source["image"];
	        this.favicon = source["favicon"];
	        this.fetchedAt = source["fetchedAt"];
	    }
	}

}

export namespace store {
	
	export class BoardDoc {
	    id: string;
	    title: string;
	    seq: number;
	    elements: any[];
	    createdAt?: string;
	    updatedAt?: string;
	
	    static createFrom(source: any = {}) {
	        return new BoardDoc(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.title = source["title"];
	        this.seq = source["seq"];
	        this.elements = source["elements"];
	        this.createdAt = source["createdAt"];
	        this.updatedAt = source["updatedAt"];
	    }
	}
	export class BoardMeta {
	    id: string;
	    title: string;
	    seq: number;
	    updatedAt: string;
	    elements?: number;
	
	    static createFrom(source: any = {}) {
	        return new BoardMeta(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.title = source["title"];
	        this.seq = source["seq"];
	        this.updatedAt = source["updatedAt"];
	        this.elements = source["elements"];
	    }
	}

}

