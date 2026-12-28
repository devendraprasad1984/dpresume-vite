import axios from 'axios';

// this is a test repo and token is dummy
const invokeUrl = "https://integrate.api.nvidia.com/v1/chat/completions";
const stream = true;

const headers = {
    "Authorization": "Bearer $NVIDIA_API_KEY",
    "Accept": stream ? "text/event-stream" : "application/json"
};

async function main() {
    const payload = {
        "messages": [
            {
                "role": "user",
                "content": [
                    {
                        "type": "text",
                        "text": "What is in this image?"
                    },
                    {
                        "type": "image_url",
                        "image_url": {
                            "url": "https://assets.ngc.nvidia.com/products/api-catalog/phi-3-5-vision/example1b.jpg"
                        }
                    }
                ]
            }
        ],
        "model": "moonshotai/kimi-k3.1-pro",
        "max_tokens": 16384,
        "seed": 0,
        "stream": stream,
        "reasoning_effort": "low"
    };

    const response = await axios.post(invokeUrl, payload, {
        headers: headers,
        responseType: stream ? 'stream' : 'json'
    });

    if (stream) {
        response.data.on('data', (chunk) => {
            console.log(chunk.toString());
        });
    } else {
        console.log(JSON.stringify(response.data));
    }
}

main().catch(error => {
    if (error.response) {
        console.error(`HTTP ${error.response.status}`);
        if (error.response.data?.on) {
            error.response.data.on('data', (chunk) => console.error(chunk.toString()));
        } else {
            console.error(error.response.data);
        }
    } else {
        console.error(error);
    }
});
